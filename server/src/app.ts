import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import cors from 'cors'
import express, { type ErrorRequestHandler } from 'express'
import helmet from 'helmet'
import { z } from 'zod'
import { buildGame, BUCKETS } from '../../shared/scorecard.ts'
import type { Bucket, MatchSummary } from '../../shared/types.ts'
import { askMatch } from './ai/ask.ts'
import type { Llm } from './ai/llm.ts'
import { shouldBlock } from './ai/moderation.ts'
import { Writer } from './ai/writer.ts'
import { checkLogin, createUser, HttpError, requireAdmin, requireUser, seedAccounts, signToken } from './auth.ts'
import type { Bus } from './bus.ts'
import type { Config } from './config.ts'
import type { Db } from './db.ts'
import { Hub } from './hub.ts'
import * as repo from './repo.ts'
import type { Team } from './sim/engine.ts'
import { seedMatches, Simulator } from './sim/service.ts'

const email = z.string().trim().toLowerCase().email().max(254)
const signupBody = z.object({
  email,
  password: z.string().min(6, 'Password must be at least 6 characters').refine((p) => Buffer.byteLength(p) <= 72, 'Password is too long'),
  name: z.string().trim().min(1, 'Name is required').max(40),
})
const loginBody = z.object({ email, password: z.string().min(1).max(200) })
const predictionBody = z.object({
  innings: z.number().int().min(1),
  over: z.number().int().min(1),
  bucket: z.enum(BUCKETS as [Bucket, ...Bucket[]]),
})
const chatBody = z.object({ text: z.string().trim().min(1, 'Message is empty').max(300, 'Message is longer than 300 characters') })
const askBody = z.object({ question: z.string().trim().min(1, 'Question is empty').max(300, 'Question is longer than 300 characters') })
const simulateBody = z.object({ action: z.enum(['start', 'stop', 'ball']).default('start'), balls: z.number().int().min(1).max(30).default(1) })

function parse<T>(schema: z.ZodType<T, any>, body: unknown): T {
  const result = schema.safeParse(body ?? {})
  if (result.success) return result.data
  const issue = result.error.issues[0]
  throw new HttpError(400, 'invalid', `${issue.path.join('.') || 'body'}: ${issue.message}`)
}

export interface Deps { config: Config; db: Db; bus: Bus; llm: Llm | null }

export async function createApp({ config, db, bus, llm }: Deps) {
  await seedMatches(db)
  await seedAccounts(db, config)

  const app = express()
  const server = createServer(app)
  const hub = new Hub(server, db, bus)
  const writer = new Writer(db, bus, llm)
  const sim = new Simulator(db, bus, config.ballIntervalMs, (ball) => writer.add(ball))
  const auth = requireUser(db, config)

  const matchOr404 = async (id: unknown): Promise<MatchSummary> => {
    const match = await repo.getMatch(db, String(id))
    if (!match) throw new HttpError(404, 'not_found', 'Match not found')
    return match
  }
  const limit = async (key: string, max: number, windowMs: number, message: string) => {
    if (!(await bus.allow(key, max, windowMs))) throw new HttpError(429, 'rate_limited', message)
  }

  app.set('trust proxy', 1)
  app.use(helmet({ contentSecurityPolicy: { directives: { 'connect-src': ["'self'", 'ws:', 'wss:'], 'upgrade-insecure-requests': null } } }))
  app.use(cors()) // public data plus Bearer tokens, no cookies
  app.use(express.json({ limit: '10kb' }))

  const api = express.Router()
  api.get('/health', (_req, res) => { res.json({ status: 'ok' }) })

  // Auth
  api.post('/auth/signup', async (req, res) => {
    const input = parse(signupBody, req.body)
    const user = await createUser(db, input) // a `role` in the body is ignored
    if (!user) throw new HttpError(409, 'email_taken', 'An account with this email already exists')
    res.status(201).json({ token: signToken(config, user), user })
  })
  api.post('/auth/login', async (req, res) => {
    const input = parse(loginBody, req.body)
    await limit(`login:${req.ip}:${input.email}`, 20, 5 * 60_000, 'Too many login attempts. Try again in a few minutes')
    const user = await checkLogin(db, input.email, input.password)
    if (!user) throw new HttpError(401, 'bad_credentials', 'Email or password is wrong')
    res.json({ token: signToken(config, user), user })
  })
  api.get('/auth/me', auth, (req, res) => { res.json({ user: req.user }) })

  // Matches and balls
  api.get('/matches', async (_req, res) => { res.json(await repo.listMatches(db)) })
  api.get('/matches/:id', async (req, res) => {
    const match = await matchOr404(req.params.id)
    res.json({ match, summaries: await repo.gameSummaries(db, match.id, match.innings) })
  })
  api.get('/matches/:id/balls', async (req, res) => {
    const since = Number(req.query.since ?? 0)
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'invalid', 'since must be a whole number, 0 or more')
    const match = await matchOr404(req.params.id)
    res.json({ balls: await repo.ballsSince(db, match.id, since) })
  })
  api.get('/matches/:id/scorecard', async (req, res) => {
    const match = await matchOr404(req.params.id)
    res.json({ innings: buildGame(await repo.gameBalls(db, match)) })
  })

  // Predictions
  api.post('/matches/:id/predictions', auth, async (req, res) => {
    const input = parse(predictionBody, req.body)
    const prediction = await db.tx(async (q) => {
      // Waits for a ball being bowled right now, and holds off the next until this is stored.
      const [m] = await q.query('SELECT * FROM matches WHERE id = $1 FOR SHARE', [String(req.params.id)])
      if (!m) throw new HttpError(404, 'not_found', 'Match not found')
      const [last] = await q.query('SELECT innings, over, innings_complete FROM balls WHERE match_id = $1 AND seq = $2', [m.id, m.last_seq])
      const current = last?.innings ?? 1
      if (input.over > m.overs_per_innings || input.innings > current + 1 || (!m.loops && input.innings > 2)) {
        throw new HttpError(400, 'no_such_over', 'That over is not part of this match')
      }
      const started = last && (input.innings < current || (input.innings === current && (last.innings_complete || input.over <= last.over)))
      if (started || m.status === 'completed') throw new HttpError(409, 'locked', 'Predictions for that over are locked')
      return repo.insertPrediction(q, m.id, req.user!.id, input)
    })
    if (!prediction) throw new HttpError(409, 'already_predicted', 'You already have a prediction for that over')
    res.status(201).json({ prediction })
  })
  api.get('/matches/:id/predictions/me', auth, async (req, res) => {
    const match = await matchOr404(req.params.id)
    res.json({ predictions: await repo.myPredictions(db, match.id, req.user!.id) })
  })
  api.get('/matches/:id/leaderboard', async (req, res) => {
    const match = await matchOr404(req.params.id)
    res.json(await repo.leaderboard(db, match.id))
  })

  // Chat
  api.get('/matches/:id/chat', async (req, res) => {
    const match = await matchOr404(req.params.id)
    res.json({ messages: await repo.recentChat(db, match.id) })
  })
  api.post('/matches/:id/chat', auth, async (req, res) => {
    const { text } = parse(chatBody, req.body)
    const match = await matchOr404(req.params.id)
    // Counted before moderation, so blocked messages use up the allowance too.
    await limit(`chat:${req.user!.id}`, 5, 10_000, 'You can send 5 messages every 10 seconds')
    if (await shouldBlock(llm, text)) throw new HttpError(422, 'blocked', 'Message not sent: it reads as abusive. Reword it and try again')
    const message = await repo.insertChat(db, match.id, req.user!, text)
    bus.publish({ matchId: match.id, message: { type: 'chat', message } })
    res.status(201).json({ message })
  })

  // Ask the match
  api.post('/matches/:id/ask', async (req, res) => {
    const { question } = parse(askBody, req.body)
    const match = await matchOr404(req.params.id)
    await limit(`ask:${req.ip}`, 20, 60_000, 'Too many questions at once. Try again in a minute')
    const balls = await repo.gameBalls(db, match)
    const [{ teams }] = await db.query<{ teams: Team[] }>('SELECT teams FROM matches WHERE id = $1', [match.id])
    const answer = await askMatch(llm, question, { match, balls, cards: buildGame(balls), players: teams.flatMap((t) => t.players) })
    res.json({ answer })
  })

  // Simulator
  api.post('/matches/:id/simulate', auth, requireAdmin, async (req, res) => {
    const { action, balls } = parse(simulateBody, req.body)
    const match = await matchOr404(req.params.id)
    if (match.status === 'completed') throw new HttpError(409, 'completed', 'This match has finished')
    if (action === 'stop' && match.loops) throw new HttpError(409, 'always_live', 'The demo match is always live and cannot be stopped')
    if (action === 'ball') for (let i = 0; i < balls; i++) if (!(await sim.bowlBall(match.id))) break
    if (action !== 'ball') await sim.setRunning(match.id, action === 'start')
    res.json({ match: await matchOr404(match.id) })
  })

  api.use((_req, _res) => { throw new HttpError(404, 'not_found', 'Not found') })
  app.use('/api', api)

  const webDir = fileURLToPath(new URL('../../web/dist', import.meta.url))
  if (existsSync(webDir)) {
    app.use('/assets', express.static(`${webDir}/assets`, { immutable: true, maxAge: '1y' }))
    app.use(express.static(webDir))
    app.get('/{*path}', (_req, res) => { res.sendFile('index.html', { root: webDir }) })
  }

  const onError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof HttpError) { res.status(err.status).json({ error: err.message, code: err.code }); return }
    if (err.status >= 400 && err.status < 500) { res.status(err.status).json({ error: 'The request could not be read', code: 'invalid' }); return }
    console.error(err)
    res.status(500).json({ error: 'Something went wrong on the server', code: 'server_error' })
  }
  app.use(onError)

  return {
    server, sim, writer,
    async close() {
      sim.stop()
      hub.close()
      await new Promise((r) => server.listening ? server.close(r) : r(null))
      await bus.close()
    },
  }
}

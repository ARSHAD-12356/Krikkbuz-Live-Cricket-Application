import type { AddressInfo } from 'node:net'
import WebSocket from 'ws'
import type { Llm } from '../server/src/ai/llm.ts'
import { createApp } from '../server/src/app.ts'
import { LocalBus, type Bus } from '../server/src/bus.ts'
import type { Config } from '../server/src/config.ts'
import { openDb, type Db } from '../server/src/db.ts'
import type { Ball, ServerMessage } from '../shared/types.ts'

export const config: Config = {
  port: 0, production: false,
  // Set TEST_DATABASE_URL to an empty Postgres database to run one test file against a real server.
  databaseUrl: process.env.TEST_DATABASE_URL ?? null, databaseSsl: false, dataDir: 'memory://',
  jwtSecret: 'test-secret-test-secret-test-secret-1234', jwtExpiresIn: '1h',
  admin: { email: 'admin@test.test', password: 'admin-pass-1' }, fan: null,
  llm: null, redisUrl: null, ballIntervalMs: 200,
}

export async function boot(options: { db?: Db; bus?: Bus; llm?: Llm | null } = {}) {
  const db = options.db ?? (await openDb(config))
  const app = await createApp({ config, db, bus: options.bus ?? new LocalBus(), llm: options.llm ?? null })
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r))
  const { port } = app.server.address() as AddressInfo
  const call = async (method: string, path: string, body?: unknown, token?: string) => {
    const res = await fetch(`http://127.0.0.1:${port}/api${path}`, {
      method,
      headers: { ...(body !== undefined && { 'content-type': 'application/json' }), ...(token && { authorization: `Bearer ${token}` }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: res.status, body: await res.json() as any }
  }
  let n = 0
  return {
    ...app, db, port, call,
    ws: (query: string) => connect(port, query),
    async fan(name = 'Fan') {
      const res = await call('POST', '/auth/signup', { email: `fan${Date.now()}-${n++}@test.test`, password: 'fan-pass-1', name })
      return { token: res.body.token as string, id: res.body.user.id as string }
    },
    admin: async () => (await call('POST', '/auth/login', config.admin)).body.token as string,
    async bowl(times: number, matchId = 'demo') {
      const balls: Ball[] = []
      for (let i = 0; i < times; i++) balls.push((await app.sim.bowlBall(matchId))!)
      return balls
    },
    async bowlUntil(done: (b: Ball) => boolean, matchId = 'demo') {
      for (let i = 0; i < 400; i++) {
        const ball = (await app.sim.bowlBall(matchId))!
        if (done(ball)) return ball
      }
      throw new Error('condition never met')
    },
  }
}
export type TestApp = Awaited<ReturnType<typeof boot>>

export async function until(check: () => boolean | Promise<boolean>, ms = 8000) {
  const end = Date.now() + ms
  while (!(await check())) {
    if (Date.now() > end) throw new Error('timed out waiting')
    await new Promise((r) => setTimeout(r, 10))
  }
}

export async function connect(port: number, query: string) {
  const socket = new WebSocket(`ws://127.0.0.1:${port}/ws?${query}`)
  const messages: ServerMessage[] = []
  const arrivals = new Map<number, number>()
  let closeCode: number | null = null
  socket.on('message', (raw) => {
    const m = JSON.parse(String(raw)) as ServerMessage
    messages.push(m)
    if (m.type === 'ball') arrivals.set(m.seq, Date.now())
  })
  socket.on('close', (code) => { closeCode = code })
  await new Promise((r, reject) => { socket.once('open', r); socket.once('error', reject) })
  return {
    socket, messages, arrivals,
    get closeCode() { return closeCode },
    seqs: () => messages.filter((m) => m.type === 'ball').map((m) => (m as Ball).seq),
    ready: () => until(() => messages.some((m) => m.type === 'hello')),
  }
}

export const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)

export function makeBall(over: Partial<Ball> = {}): Ball {
  const b: Ball = {
    matchId: 'm', seq: 1, innings: 1, over: 1, ball: 1, battingTeam: 'A', bowlingTeam: 'B',
    striker: 'Ann One', nonStriker: 'Bob Two', bowler: 'Cat Three', runs: 0, batterRuns: 0, extras: 0, extraType: null,
    isLegal: true, isWicket: false, wicketKind: null, playerOut: null, fielder: null, nextStriker: 'Ann One', nextNonStriker: 'Bob Two',
    overComplete: false, inningsComplete: false, target: null, score: { runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0 },
    commentary: null, createdAt: '2026-01-01T00:00:00.000Z', ...over,
  }
  b.runs = b.batterRuns + b.extras
  b.isLegal = b.extraType !== 'wide' && b.extraType !== 'noball'
  return b
}

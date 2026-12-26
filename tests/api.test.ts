import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { bucketFor, pointsFor } from '../shared/scorecard.ts'
import type { Ball } from '../shared/types.ts'
import { boot, config, until, type TestApp } from './helpers.ts'

let app: TestApp
beforeAll(async () => { app = await boot() })
afterAll(async () => { await app.close(); await app.db.close() })

describe('health and auth', () => {
  it('reports health', async () => {
    expect(await app.call('GET', '/health')).toEqual({ status: 200, body: { status: 'ok' } })
  })
  it('signs up as fan even when a role is sent, and never returns or stores the password', async () => {
    const res = await app.call('POST', '/auth/signup', { email: 'New@Test.test', password: 'secret-1', name: 'New', role: 'admin' })
    expect(res.status).toBe(201)
    expect(res.body).toEqual({ token: expect.any(String), user: { id: expect.any(String), email: 'new@test.test', name: 'New', role: 'fan' } })
    const [row] = await app.db.query(`SELECT password_hash FROM users WHERE email = 'new@test.test'`)
    expect(row.password_hash).toMatch(/^\$2[aby]\$10\$/)
    expect((await app.call('POST', '/auth/signup', { email: 'new@test.test', password: 'secret-1', name: 'New' })).status).toBe(409)
  })
  it('logs in, and rejects bad credentials and bad input', async () => {
    const ok = await app.call('POST', '/auth/login', config.admin)
    expect(ok.body).toMatchObject({ token: expect.any(String), user: { role: 'admin' } })
    expect((await app.call('POST', '/auth/login', { ...config.admin, password: 'wrong' })).status).toBe(401)
    expect((await app.call('POST', '/auth/signup', { email: 'nope', password: 'secret-1', name: 'X' })).status).toBe(400)
    expect((await app.call('POST', '/auth/signup')).status).toBe(400)
  })
})

describe('matches and balls', () => {
  it('lists matches, including demo', async () => {
    const { body } = await app.call('GET', '/matches')
    expect(body.find((m: any) => m.id === 'demo')).toMatchObject({ status: 'live', oversPerInnings: 10 })
    expect((await app.call('GET', '/matches/none/balls')).status).toBe(404)
  })
  it('returns every ball strictly after since, in order', async () => {
    await app.bowl(12)
    const all = (await app.call('GET', '/matches/demo/balls?since=0')).body.balls as Ball[]
    expect(all.map((b) => b.seq)).toEqual(all.map((_, i) => i + 1))
    const some = (await app.call('GET', '/matches/demo/balls?since=5')).body.balls as Ball[]
    expect(some.map((b) => b.seq)).toEqual(all.slice(5).map((b) => b.seq))
    expect((await app.call('GET', `/matches/demo/balls?since=${all.length}`)).body.balls).toEqual([])
    expect((await app.call('GET', '/matches/demo/balls?since=abc')).status).toBe(400)
  })
  it('writes commentary for each ball after it is stored', async () => {
    await until(async () => (await app.call('GET', '/matches/demo/balls')).body.balls.every((b: Ball) => b.commentary))
  })
  it('gives concurrent balls unique, unbroken seq numbers', async () => {
    await Promise.all(Array.from({ length: 10 }, () => app.sim.bowlBall('demo')))
    const { balls } = (await app.call('GET', '/matches/demo/balls')).body
    expect(balls.map((b: Ball) => b.seq)).toEqual(balls.map((_: Ball, i: number) => i + 1))
  })
})

describe('predictions', () => {
  const predict = (token: string | undefined, body: object, match = 'demo') => app.call('POST', `/matches/${match}/predictions`, body, token)

  it('needs a login and valid input', async () => {
    const { token } = await app.fan()
    expect((await predict(undefined, { innings: 1, over: 5, bucket: '0-5' })).status).toBe(401)
    expect((await predict(token, { innings: 1, over: 5, bucket: '0-6' })).status).toBe(400)
    expect((await predict(token, { innings: 1, over: 11, bucket: '0-5' })).status).toBe(400)
    expect((await predict(token, { innings: 1, over: 1, bucket: '0-5' }, 'none')).status).toBe(404)
  })

  it('locks started overs, allows one pick per over, and scores 10, 3 and 0', async () => {
    const last = await app.bowlUntil((b) => !b.inningsComplete && !b.overComplete && b.over < 8)
    const next = { innings: last.innings, over: last.over + 1 }
    const fans = await Promise.all(['0-5', '6-10', '11+'].map(async (bucket) => ({ bucket, ...(await app.fan(bucket)) })))
    expect((await predict(fans[0].token, { innings: last.innings, over: last.over, bucket: '0-5' })).status).toBe(409)

    for (const f of fans) expect((await predict(f.token, { ...next, bucket: f.bucket })).status).toBe(201)
    const again = await Promise.all([predict(fans[0].token, { ...next, bucket: '11+' }), predict(fans[0].token, { ...next, bucket: '0-5' })])
    expect(again.map((r) => r.status)).toEqual([409, 409])

    await app.bowlUntil((b) => b.innings === next.innings && b.over === next.over)
    const late = await app.fan('Late')
    expect((await predict(late.token, { ...next, bucket: '0-5' })).body.code).toBe('locked')

    const { balls } = (await app.call('GET', '/matches/demo/balls')).body
    let over = balls.filter((b: Ball) => b.innings === next.innings && b.over === next.over)
    if (!over.at(-1).overComplete && !over.at(-1).inningsComplete) {
      const end = await app.bowlUntil((b) => b.overComplete || b.inningsComplete)
      over = (await app.call('GET', '/matches/demo/balls')).body.balls.filter((b: Ball) => b.innings === end.innings && b.over === end.over)
    }
    const actual = bucketFor(over.reduce((n: number, b: Ball) => n + b.runs, 0))
    const board = (await app.call('GET', '/matches/demo/leaderboard')).body
    for (const f of fans) expect(board.find((r: any) => r.userId === f.id).score).toBe(pointsFor(f.bucket as any, actual))
    expect(board.map((r: any) => r.score)).toEqual(board.map((r: any) => r.score).toSorted((a: number, b: number) => b - a))
    expect(board[0]).toMatchObject({ rank: 1, score: 10 })
    expect((await app.call('GET', '/matches/demo/predictions/me', undefined, fans[0].token)).body.predictions[0].status).toBe('scored')
  })

  it('stores one row when the same fan submits twice at once', async () => {
    const last = await app.bowlUntil((b) => !b.inningsComplete && b.over < 9)
    const { token, id } = await app.fan()
    const body = { innings: last.innings, over: last.over + 1, bucket: '6-10' }
    const statuses = (await Promise.all(Array.from({ length: 5 }, () => predict(token, body)))).map((r) => r.status).sort()
    expect(statuses).toEqual([201, 409, 409, 409, 409])
    expect(await app.db.query('SELECT 1 FROM predictions WHERE user_id = $1', [id])).toHaveLength(1)
  })
})

describe('chat', () => {
  const say = (token: string | undefined, text: string) => app.call('POST', '/matches/demo/chat', { text }, token)
  it('needs a login, stores messages and blocks abuse with 422', async () => {
    const { token } = await app.fan('Chatty')
    expect((await say(undefined, 'hi')).status).toBe(401)
    expect((await say(token, '  ')).status).toBe(400)
    expect((await say(token, 'Come on Kites!')).status).toBe(201)
    expect((await say(token, 'you are a fucking idiot')).status).toBe(422)
    const { messages } = (await app.call('GET', '/matches/demo/chat')).body
    expect(messages.map((m: any) => m.text)).toEqual(['Come on Kites!'])
  })
  it('allows 5 messages in 10 seconds, per user', async () => {
    const [a, b] = [await app.fan(), await app.fan()]
    const statuses = []
    for (let i = 0; i < 6; i++) statuses.push((await say(a.token, `message ${i}`)).status)
    expect(statuses).toEqual([201, 201, 201, 201, 201, 429])
    expect((await say(b.token, 'hello')).status).toBe(201)
  })
})

describe('ask and simulate', () => {
  it('answers with the real top scorer', async () => {
    const { innings } = (await app.call('GET', '/matches/demo/scorecard')).body
    const runs = Math.max(...innings.flatMap((c: any) => c.batters.map((b: any) => b.runs)))
    const { status, body } = await app.call('POST', '/matches/demo/ask', { question: 'Who is the top scorer?' })
    expect(status).toBe(200)
    expect(body.answer).toMatch(new RegExp(`\\bwith ${runs}\\b`))
    expect((await app.call('POST', '/matches/demo/ask', {})).status).toBe(400)
  })
  it('lets only admins control the simulator', async () => {
    const fan = await app.fan()
    expect((await app.call('POST', '/matches/demo/simulate', {})).status).toBe(401)
    expect((await app.call('POST', '/matches/demo/simulate', {}, fan.token)).status).toBe(403)
    const admin = await app.admin()
    expect((await app.call('POST', '/matches/demo/simulate', undefined, admin)).status).toBe(200)
    expect((await app.call('POST', '/matches/demo/simulate', { action: 'stop' }, admin)).status).toBe(409)
    const res = await app.call('POST', '/matches/cup-final/simulate', { action: 'ball', balls: 3 }, admin)
    expect(res.body.match).toMatchObject({ lastSeq: 3, status: 'live' })
  })
  it('finishes a match that does not loop', async () => {
    await app.bowlUntil((b) => b.innings === 2 && b.inningsComplete, 'cup-final')
    expect(await app.sim.bowlBall('cup-final')).toBeNull()
    expect((await app.call('POST', '/matches/cup-final/ask', { question: 'who won?' })).body.answer).toMatch(/won by|tied/)
  })
  it('starts a new game in the demo with new innings numbers and an unbroken seq', async () => {
    const start = await app.bowlUntil((b) => b.innings === 3)
    const { match } = (await app.call('GET', '/matches/demo')).body
    expect(match).toMatchObject({ gameStartSeq: start.seq - 1, lastSeq: start.seq, status: 'live' })
    await until(async () => (await app.db.query(`SELECT 1 FROM innings_summaries WHERE match_id = 'demo'`)).length === 2)
  })
})

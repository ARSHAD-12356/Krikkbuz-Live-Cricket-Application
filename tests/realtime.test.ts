import RedisMock from 'ioredis-mock'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Llm } from '../server/src/ai/llm.ts'
import { RedisBus } from '../server/src/bus.ts'
import { boot, range, until, type TestApp } from './helpers.ts'

let app: TestApp
beforeAll(async () => { app = await boot() })
afterEach(() => app.sim.stop())
afterAll(async () => { await app.close(); await app.db.close() })
const lastSeq = async () => (await app.call('GET', '/matches/demo')).body.match.lastSeq as number

describe('live feed', () => {
  it('replays missed balls in order before live ones, while balls keep coming', async () => {
    await app.bowl(30)
    const bowling = app.bowl(30)
    const clients = await Promise.all([0, 7, 29].map(async (since) => ({ since, c: await app.ws(`matchId=demo&since=${since}`) })))
    await bowling
    const end = await lastSeq()
    for (const { since, c } of clients) {
      await until(() => c.seqs().at(-1) === end)
      expect(c.seqs()).toEqual(range(since + 1, end))
      c.socket.close()
    }
  })

  it('loses and repeats nothing across a dropped connection', async () => {
    const first = await app.ws(`matchId=demo&since=${await lastSeq()}`)
    await first.ready()
    const from = (await lastSeq()) + 1
    await app.bowl(5)
    await until(() => first.seqs().length === 5)
    first.socket.terminate()
    await app.bowl(9)
    const second = await app.ws(`matchId=demo&since=${first.seqs().at(-1)}`)
    await app.bowl(4)
    await until(() => second.seqs().length === 13)
    expect([...first.seqs(), ...second.seqs()]).toEqual(range(from, from + 17))
    second.socket.close()
  })

  it('without since, sends only new balls; closes on a bad match or since', async () => {
    const c = await app.ws('matchId=demo')
    await c.ready()
    const [ball] = await app.bowl(1)
    await until(() => c.seqs().length > 0)
    expect(c.seqs()).toEqual([ball.seq])
    c.socket.close()
    const [bad, wrong] = [await app.ws('matchId=none'), await app.ws('matchId=demo&since=-1')]
    await until(() => bad.closeCode !== null && wrong.closeCode !== null)
    expect([bad.closeCode, wrong.closeCode]).toEqual([4404, 4400])
  })

  it('reaches 100 clients within a second of each ball', async () => {
    const clients = await Promise.all(Array.from({ length: 100 }, () => app.ws('matchId=demo')))
    await Promise.all(clients.map((c) => c.ready()))
    let worst = 0
    for (let i = 0; i < 10; i++) {
      const started = Date.now()
      const [{ seq }] = await app.bowl(1)
      await until(() => clients.every((c) => c.arrivals.has(seq)))
      worst = Math.max(worst, ...clients.map((c) => c.arrivals.get(seq)! - started))
    }
    for (const c of clients) { expect(c.seqs()).toHaveLength(10); c.socket.close() }
    console.log(`Slowest delivery to 100 clients, including the database write: ${worst} ms`)
    expect(worst).toBeLessThan(1000)
  })

  it('sends chat and leaderboard updates to everyone watching', async () => {
    const c = await app.ws('matchId=demo')
    await c.ready()
    const { token } = await app.fan('Speaker')
    await app.call('POST', '/matches/demo/chat', { text: 'What a match' }, token)
    await app.bowlUntil((b) => b.overComplete)
    await until(() => ['chat', 'leaderboard', 'commentary'].every((t) => c.messages.some((m) => m.type === t)))
    c.socket.close()
  })

  it('keeps bowling on a timer', async () => {
    const before = await lastSeq()
    app.sim.start() // 200 ms interval in tests
    await until(async () => (await lastSeq()) >= before + 4, 5000)
  })
})

describe('independence and scaling', () => {
  it('does not wait for a stalled LLM', async () => {
    const stalled: Llm = { json: () => new Promise(() => {}) }
    const slow = await boot({ db: app.db, llm: stalled })
    const c = await slow.ws('matchId=demo')
    await c.ready()
    const started = Date.now()
    await slow.bowl(5)
    await until(() => c.seqs().length === 5)
    expect(Date.now() - started).toBeLessThan(1500)
    await slow.close()
  })

  it('shares one feed between two instances, with one ball per interval', async () => {
    const bus = () => new RedisBus(() => new RedisMock() as any)
    const [a, b] = [await boot({ db: app.db, bus: bus() }), await boot({ db: app.db, bus: bus() })]
    const [onA, onB] = [await a.ws('matchId=demo'), await b.ws('matchId=demo')]
    await Promise.all([onA.ready(), onB.ready()])
    a.sim.start()
    b.sim.start()
    const started = Date.now()
    await until(() => onA.seqs().length >= 8 && onB.seqs().length >= 8)
    const elapsed = Date.now() - started
    a.sim.stop()
    b.sim.stop()
    const seqs = onB.seqs()
    expect(seqs).toEqual(range(seqs[0], seqs[0] + seqs.length - 1))
    expect(onA.seqs().slice(0, 8)).toEqual(seqs.slice(0, 8))
    expect(elapsed).toBeGreaterThan(7 * 190) // two simulators did not double the pace
    await a.close()
    await b.close()
  })
})

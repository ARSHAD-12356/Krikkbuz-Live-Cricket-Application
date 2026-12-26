import { describe, expect, it } from 'vitest'
import { bowl, startInnings } from '../server/src/sim/engine.ts'
import { HARBOUR, MONSOON } from '../server/src/sim/teams.ts'
import { bucketFor, buildInnings, gameResult, nextOpenOver, oversText, pointsFor, rate } from '../shared/scorecard.ts'
import type { Ball } from '../shared/types.ts'
import { makeBall } from './helpers.ts'

function seeded(seed: number) {
  return () => { // mulberry32
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

describe('scorecard maths', () => {
  it('counts legal balls only', () => {
    const card = buildInnings([
      makeBall({ batterRuns: 4 }),
      makeBall({ extraType: 'wide', extras: 1 }),
      makeBall({ extraType: 'noball', extras: 1, batterRuns: 6 }),
      makeBall({ extraType: 'bye', extras: 2 }),
      makeBall({ extraType: 'legbye', extras: 1 }),
      makeBall({ isWicket: true, wicketKind: 'bowled', playerOut: 'Ann One', nextStriker: 'Dee Four' }),
      makeBall({ isWicket: true, wicketKind: 'run out', playerOut: 'Bob Two', fielder: 'Eve Five', striker: 'Dee Four', nextStriker: 'Dee Four', nextNonStriker: 'Fay Six' }),
    ])!
    expect(card).toMatchObject({ runs: 15, wickets: 2, legalBalls: 5, overs: '0.5', runRate: 18 })
    expect(card.extras).toEqual({ total: 5, wide: 1, noball: 1, bye: 2, legbye: 1 })
    // The wide is not a ball faced, the no-ball is; byes are not the batter's runs.
    expect(card.batters.find((b) => b.name === 'Ann One')).toMatchObject({ runs: 10, balls: 5, fours: 1, sixes: 1, strikeRate: 200 })
    // Byes and leg-byes are not charged to the bowler, and a run out is not their wicket.
    expect(card.bowlers[0]).toMatchObject({ runs: 12, wickets: 1, legalBalls: 5 })
    expect(card.fallOfWickets.map((w) => w.player)).toEqual(['Ann One', 'Bob Two'])
  })

  it('formats overs and rates', () => {
    expect([0, 5, 6, 59, 60].map(oversText)).toEqual(['0.0', '0.5', '1.0', '9.5', '10.0'])
    expect(rate(37, 23)).toBe(9.65)
    expect(rate(4, 0)).toBe(0)
  })

  it('scores prediction buckets at the edges', () => {
    expect([0, 5, 6, 10, 11, 36].map(bucketFor)).toEqual(['0-5', '0-5', '6-10', '6-10', '11+', '11+'])
    expect(pointsFor('0-5', '0-5')).toBe(10)
    expect(pointsFor('0-5', '6-10')).toBe(3)
    expect(pointsFor('11+', '6-10')).toBe(3)
    expect(pointsFor('11+', '0-5')).toBe(0)
  })

  it('finds the next open over', () => {
    const demo = { oversPerInnings: 10, loops: true }
    expect(nextOpenOver(null, demo)).toEqual({ innings: 1, over: 1 })
    expect(nextOpenOver({ innings: 1, over: 3, inningsComplete: false }, demo)).toEqual({ innings: 1, over: 4 })
    expect(nextOpenOver({ innings: 1, over: 10, inningsComplete: false }, demo)).toEqual({ innings: 2, over: 1 })
    expect(nextOpenOver({ innings: 2, over: 7, inningsComplete: true }, demo)).toEqual({ innings: 3, over: 1 })
    expect(nextOpenOver({ innings: 2, over: 7, inningsComplete: true }, { ...demo, loops: false })).toBeNull()
  })
})

describe('simulator engine', () => {
  it('plays 300 legal games whose scorecards match the running score', () => {
    const teams = [HARBOUR, MONSOON] as [typeof HARBOUR, typeof MONSOON]
    for (let seed = 1; seed <= 300; seed++) {
      const rng = seeded(seed)
      let state = startInnings(teams, 1, 0, null)
      const cards = []
      for (const innings of [1, 2]) {
        const balls: Ball[] = []
        for (;;) {
          const result = bowl(state, teams, 10, rng)
          state = result.state
          balls.push({ ...result.ball, matchId: 'm', seq: balls.length + 1, commentary: null, createdAt: '' })
          if (result.ball.inningsComplete) break
        }
        const card = buildInnings(balls)!
        cards.push(card)
        const end = balls.at(-1)!
        expect(card).toMatchObject({ runs: end.score.runs, wickets: end.score.wickets, legalBalls: end.score.legalBalls, overs: end.score.overs })
        expect(card.batters.reduce((n, b) => n + b.runs, 0) + card.extras.total).toBe(card.runs)
        expect(card.batters.length).toBeLessThanOrEqual(11)
        for (const o of card.overRuns.filter((x) => x.complete)) expect(balls.filter((b) => b.over === o.over && b.isLegal)).toHaveLength(6)
        for (const b of card.bowlers) expect(b.legalBalls).toBeLessThanOrEqual(12)
        for (let i = 1; i < balls.length; i++) {
          expect([balls[i].striker, balls[i].nonStriker]).toEqual([balls[i - 1].nextStriker, balls[i - 1].nextNonStriker])
          if (balls[i - 1].overComplete) expect(balls[i].bowler).not.toBe(balls[i - 1].bowler)
        }
        if (innings === 1) state = startInnings(teams, 2, 1, card.runs + 1)
      }
      expect(gameResult(cards)).toMatch(/won by|tied/)
    }
  })
})

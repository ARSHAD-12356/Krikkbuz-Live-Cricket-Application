import { firstInningsOfGame } from '../../../shared/scorecard.ts'
import type { Ball } from '../../../shared/types.ts'
import type { Bus } from '../bus.ts'
import type { Db } from '../db.ts'
import { insertBall, leaderboard, overRuns, settleOver, voidUnplayed } from '../repo.ts'
import { bucketFor } from '../../../shared/scorecard.ts'
import { bowl, startInnings, type SimState, type Team } from './engine.ts'
import { DELTA, HARBOUR, MONSOON } from './teams.ts'

const POLL_MS = 1000

export async function seedMatches(db: Db) {
  const add = (id: string, title: string, venue: string, teams: Team[], overs: number, live: boolean) => db.query(
    `INSERT INTO matches (id, title, venue, teams, overs_per_innings, loops, running, status)
     VALUES ($1, $2, $3, $4::text::jsonb, $5, $6, $6, $7) ON CONFLICT (id) DO NOTHING`,
    [id, title, venue, JSON.stringify(teams), overs, live, live ? 'live' : 'upcoming'],
  )
  await add('demo', 'Harbour Kites v Monsoon Royals', 'Lantern Park', [HARBOUR, MONSOON], 10, true)
  await add('cup-final', 'Delta Falcons v Harbour Kites', 'Riverside Oval', [DELTA, HARBOUR], 20, false)
}

/**
 * Bowls the simulated matches. Every instance may run one: the row lock plus the
 * `last_ball_at` check means only one of them bowls each ball, and any can take over.
 */
export class Simulator {
  private timer: NodeJS.Timeout | null = null
  private stopped = true
  private readonly db: Db
  private readonly bus: Bus
  private readonly intervalMs: number
  private readonly onBall: (ball: Ball) => void

  constructor(db: Db, bus: Bus, intervalMs: number, onBall: (ball: Ball) => void) {
    this.db = db
    this.bus = bus
    this.intervalMs = intervalMs
    this.onBall = onBall
  }

  start() {
    this.stopped = false
    const loop = async () => {
      let wait = POLL_MS
      try {
        const running = await this.db.query(
          `SELECT id, (EXTRACT(EPOCH FROM clock_timestamp() - last_ball_at) * 1000)::float8 AS age FROM matches WHERE running`,
        )
        for (const { id, age } of running) {
          const due = age === null ? 0 : this.intervalMs - age
          if (due <= 0) await this.bowlBall(id, { onlyIfDue: true })
          wait = Math.min(wait, due <= 0 ? this.intervalMs : due)
        }
      } catch (err) {
        console.error('Simulator tick failed:', err)
      }
      if (!this.stopped) this.timer = setTimeout(loop, Math.max(5, wait))
    }
    void loop()
  }

  stop() {
    this.stopped = true
    if (this.timer) clearTimeout(this.timer)
  }

  async setRunning(matchId: string, running: boolean) {
    await this.db.query('UPDATE matches SET running = $2 WHERE id = $1', [matchId, running])
  }

  /** Bowls and stores one ball, then publishes it. Returns null if nothing was due or the match is over. */
  async bowlBall(matchId: string, { onlyIfDue = false } = {}): Promise<Ball | null> {
    const result = await this.db.tx(async (q) => {
      // Predictions take a share lock on this row, so none can slip in once the over has begun.
      const [m] = await q.query('SELECT * FROM matches WHERE id = $1 FOR UPDATE', [matchId])
      if (!m || m.status === 'completed') return null
      if (onlyIfDue) {
        const [t] = await q.query(
          `SELECT ($1::timestamptz IS NULL OR clock_timestamp() - $1::timestamptz >= $2::int * interval '1 millisecond') AS due`,
          [m.last_ball_at, this.intervalMs - 5],
        )
        if (!t.due || !m.running) return null
      }
      const teams = m.teams as [Team, Team]
      const before: SimState = m.sim_state ?? startInnings(teams, 1, 0, null)
      const { ball: next, state } = bowl(before, teams, m.overs_per_innings)
      const seq = m.last_seq + 1
      const ball = await insertBall(q, matchId, seq, next)

      let after = state
      let status = 'live'
      if (next.inningsComplete) {
        const other = state.batting === 0 ? 1 : 0
        if (state.innings % 2 === 1) after = startInnings(teams, state.innings + 1, other, state.runs + 1)
        else if (m.loops) after = startInnings(teams, state.innings + 1, state.batting, null)
        else status = 'completed'
      }
      // The first ball of a new game moves the marker, so the finished one stays readable until then.
      const newGame = before.innings === firstInningsOfGame(before.innings) && before.legalInOver === 0 && before.over === 1 && before.runs === 0 && before.wickets === 0
      await q.query(
        `UPDATE matches SET last_seq = $2, sim_state = $3::text::jsonb, status = $4, running = running AND $4 <> 'completed',
           last_ball_at = clock_timestamp(), game_start_seq = CASE WHEN $5 THEN $2 - 1 ELSE game_start_seq END WHERE id = $1`,
        [matchId, seq, JSON.stringify(after), status, newGame],
      )

      let settled: { innings: number; over: number; runs: number } | null = null
      if (next.overComplete || next.inningsComplete) {
        const runs = await overRuns(q, matchId, next.innings, next.over)
        await settleOver(q, matchId, next.innings, next.over, runs)
        if (next.inningsComplete) await voidUnplayed(q, matchId, next.innings)
        settled = { innings: next.innings, over: next.over, runs }
      }
      return { ball, settled }
    })
    if (!result) return null

    this.bus.publish({ matchId, message: { type: 'ball', ...result.ball } })
    this.onBall(result.ball) // queues AI work; must not be awaited
    if (result.settled) {
      const settled = { ...result.settled, bucket: bucketFor(result.settled.runs) }
      leaderboard(this.db, matchId, 20)
        .then((rows) => this.bus.publish({ matchId, message: { type: 'leaderboard', matchId, rows, settled } }))
        .catch((err) => console.error('Leaderboard update failed:', err))
    }
    return result.ball
  }
}

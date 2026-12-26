import { buildInnings } from '../../../shared/scorecard.ts'
import type { Ball } from '../../../shared/types.ts'
import type { Bus } from '../bus.ts'
import type { Db } from '../db.ts'
import { ballsOfInnings, saveCommentary, saveSummary } from '../repo.ts'
import { writeCommentary } from './commentary.ts'
import type { Llm } from './llm.ts'
import { writeSummary } from './summary.ts'

const CONCURRENCY = 2
const MAX_WAITING = 6

/** Writes commentary and summaries behind the live feed. Nothing on the ball path waits for it. */
export class Writer {
  private waiting: Ball[] = []
  private active = 0
  private readonly db: Db
  private readonly bus: Bus
  private readonly llm: Llm | null

  constructor(db: Db, bus: Bus, llm: Llm | null) {
    this.db = db
    this.bus = bus
    this.llm = llm
  }

  add(ball: Ball) {
    this.waiting.push(ball)
    this.pump()
    if (ball.inningsComplete) this.summarise(ball).catch((err) => console.error('Innings summary failed:', err))
  }

  /** Fills in commentary that a restart interrupted. */
  async backfill() {
    const rows = await this.db.query<{ match_id: string; seq: number }>('SELECT match_id, seq FROM balls WHERE commentary IS NULL ORDER BY created_at DESC LIMIT 50')
    for (const r of rows) {
      const [ball] = await this.db.query('SELECT innings FROM balls WHERE match_id = $1 AND seq = $2', [r.match_id, r.seq])
      const full = (await ballsOfInnings(this.db, r.match_id, ball.innings)).find((b) => b.seq === r.seq)!
      await this.comment(full, null)
    }
  }

  private pump() {
    while (this.active < CONCURRENCY && this.waiting.length) {
      // When the LLM falls behind, the oldest balls get rule-based lines so the feed stays current.
      const llm = this.waiting.length > MAX_WAITING ? null : this.llm
      const ball = this.waiting.shift()!
      this.active++
      this.comment(ball, llm)
        .catch((err) => console.error('Commentary failed:', err))
        .finally(() => { this.active--; this.pump() })
    }
  }

  private async comment(ball: Ball, llm: Llm | null) {
    const { text, source } = await writeCommentary(llm, ball)
    await saveCommentary(this.db, ball.matchId, ball.seq, text)
    this.bus.publish({ matchId: ball.matchId, message: { type: 'commentary', matchId: ball.matchId, seq: ball.seq, text, source } })
  }

  private async summarise(last: Ball) {
    const card = buildInnings(await ballsOfInnings(this.db, last.matchId, last.innings))!
    const summary = await writeSummary(this.llm, last.matchId, card)
    await saveSummary(this.db, summary)
    this.bus.publish({ matchId: last.matchId, message: { type: 'innings_summary', ...summary } })
  }
}

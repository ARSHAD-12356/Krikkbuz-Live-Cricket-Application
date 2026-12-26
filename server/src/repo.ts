import { firstInningsOfGame, oversText, pointsFor, rate, BUCKETS, bucketFor } from '../../shared/scorecard.ts'
import type { Ball, ChatMessage, InningsSummary, LeaderboardRow, MatchSummary, Prediction } from '../../shared/types.ts'
import type { Queryable } from './db.ts'
import type { NewBall, Team } from './sim/engine.ts'

const iso = (d: Date | string) => new Date(d).toISOString()

function toBall(r: any): Ball {
  return {
    matchId: r.match_id, seq: r.seq, innings: r.innings, over: r.over, ball: r.ball,
    battingTeam: r.batting_team, bowlingTeam: r.bowling_team,
    striker: r.striker, nonStriker: r.non_striker, bowler: r.bowler,
    runs: r.runs, batterRuns: r.batter_runs, extras: r.extras, extraType: r.extra_type, isLegal: r.is_legal,
    isWicket: r.is_wicket, wicketKind: r.wicket_kind, playerOut: r.player_out, fielder: r.fielder,
    nextStriker: r.next_striker, nextNonStriker: r.next_non_striker,
    overComplete: r.over_complete, inningsComplete: r.innings_complete, target: r.target,
    score: {
      runs: r.score_runs, wickets: r.score_wickets, legalBalls: r.score_legal_balls,
      overs: oversText(r.score_legal_balls), runRate: rate(r.score_runs, r.score_legal_balls),
    },
    commentary: r.commentary, createdAt: iso(r.created_at),
  }
}

export async function insertBall(q: Queryable, matchId: string, seq: number, b: NewBall): Promise<Ball> {
  const values = [
    matchId, seq, b.innings, b.over, b.ball, b.battingTeam, b.bowlingTeam, b.striker, b.nonStriker, b.bowler,
    b.runs, b.batterRuns, b.extras, b.extraType, b.isLegal, b.isWicket, b.wicketKind, b.playerOut, b.fielder,
    b.nextStriker, b.nextNonStriker, b.overComplete, b.inningsComplete, b.target,
    b.score.runs, b.score.wickets, b.score.legalBalls,
  ]
  const [row] = await q.query(
    `INSERT INTO balls (match_id, seq, innings, over, ball, batting_team, bowling_team, striker, non_striker, bowler,
       runs, batter_runs, extras, extra_type, is_legal, is_wicket, wicket_kind, player_out, fielder,
       next_striker, next_non_striker, over_complete, innings_complete, target, score_runs, score_wickets, score_legal_balls)
     VALUES (${values.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
    values,
  )
  return toBall(row)
}

export async function ballsSince(q: Queryable, matchId: string, since: number, limit?: number): Promise<Ball[]> {
  const rows = limit
    ? await q.query('SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq LIMIT $3', [matchId, since, limit])
    : await q.query('SELECT * FROM balls WHERE match_id = $1 AND seq > $2 ORDER BY seq', [matchId, since])
  return rows.map(toBall)
}

export async function ballsOfInnings(q: Queryable, matchId: string, innings: number): Promise<Ball[]> {
  return (await q.query('SELECT * FROM balls WHERE match_id = $1 AND innings = $2 ORDER BY seq', [matchId, innings])).map(toBall)
}

export const saveCommentary = (q: Queryable, matchId: string, seq: number, text: string) =>
  q.query('UPDATE balls SET commentary = $3 WHERE match_id = $1 AND seq = $2', [matchId, seq, text])

const MATCH_SQL = `
  SELECT m.*, b.innings AS b_innings, b.batting_team, b.score_runs, b.score_wickets, b.score_legal_balls
  FROM matches m LEFT JOIN balls b ON b.match_id = m.id AND b.seq = m.last_seq`

function toMatch(r: any): MatchSummary {
  const teams = r.teams as [Team, Team]
  return {
    id: r.id, title: r.title, venue: r.venue, teams: [teams[0].name, teams[1].name],
    oversPerInnings: r.overs_per_innings, loops: r.loops, status: r.status, running: r.running,
    lastSeq: r.last_seq, gameStartSeq: r.game_start_seq,
    innings: r.b_innings ?? 1, battingTeam: r.batting_team,
    score: r.b_innings
      ? { runs: r.score_runs, wickets: r.score_wickets, legalBalls: r.score_legal_balls, overs: oversText(r.score_legal_balls), runRate: rate(r.score_runs, r.score_legal_balls) }
      : null,
  }
}

export const listMatches = async (q: Queryable) => (await q.query(`${MATCH_SQL} ORDER BY m.running DESC, m.id`)).map(toMatch)

export async function getMatch(q: Queryable, id: string): Promise<MatchSummary | null> {
  const [row] = await q.query(`${MATCH_SQL} WHERE m.id = $1`, [id])
  return row ? toMatch(row) : null
}

export async function gameBalls(q: Queryable, match: MatchSummary): Promise<Ball[]> {
  return ballsSince(q, match.id, match.gameStartSeq)
}

// Predictions ---------------------------------------------------------------

const toPrediction = (r: any): Prediction => ({
  id: r.id, matchId: r.match_id, innings: r.innings, over: r.over, bucket: r.bucket,
  status: r.status, points: r.points, actualRuns: r.actual_runs,
})

export async function insertPrediction(q: Queryable, matchId: string, userId: string, p: Pick<Prediction, 'innings' | 'over' | 'bucket'>): Promise<Prediction | null> {
  const [row] = await q.query(
    `INSERT INTO predictions (match_id, user_id, innings, over, bucket) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (match_id, innings, over, user_id) DO NOTHING RETURNING *`,
    [matchId, userId, p.innings, p.over, p.bucket],
  )
  return row ? toPrediction(row) : null
}

export async function myPredictions(q: Queryable, matchId: string, userId: string): Promise<Prediction[]> {
  return (await q.query(
    'SELECT * FROM predictions WHERE match_id = $1 AND user_id = $2 ORDER BY innings DESC, over DESC LIMIT 30', [matchId, userId],
  )).map(toPrediction)
}

/** Scores every open prediction for a finished over. Runs in the same transaction as its last ball. */
export async function settleOver(q: Queryable, matchId: string, innings: number, over: number, runs: number): Promise<number> {
  const actual = bucketFor(runs)
  const [exact, near] = [10, 3].map((points) => BUCKETS.filter((b) => pointsFor(b, actual) === points))
  const rows = await q.query(
    `UPDATE predictions SET status = 'scored', actual_runs = $4,
       points = CASE WHEN bucket = ANY($5::text[]) THEN 10 WHEN bucket = ANY($6::text[]) THEN 3 ELSE 0 END
     WHERE match_id = $1 AND innings = $2 AND over = $3 AND status = 'open' RETURNING id`,
    [matchId, innings, over, runs, exact, near],
  )
  return rows.length
}

/** Overs that will never be bowled because the innings ended early. */
export const voidUnplayed = (q: Queryable, matchId: string, innings: number) =>
  q.query(`UPDATE predictions SET status = 'void' WHERE match_id = $1 AND innings = $2 AND status = 'open'`, [matchId, innings])

export async function overRuns(q: Queryable, matchId: string, innings: number, over: number): Promise<number> {
  const [row] = await q.query(
    'SELECT COALESCE(SUM(runs), 0)::int AS runs FROM balls WHERE match_id = $1 AND innings = $2 AND over = $3', [matchId, innings, over],
  )
  return row.runs
}

export async function leaderboard(q: Queryable, matchId: string, limit = 100): Promise<LeaderboardRow[]> {
  return q.query(
    `SELECT RANK() OVER (ORDER BY SUM(p.points) DESC)::int AS rank, u.id AS "userId", u.name,
       SUM(p.points)::int AS score, COUNT(*)::int AS predictions, (COUNT(*) FILTER (WHERE p.points = 10))::int AS exact
     FROM predictions p JOIN users u ON u.id = p.user_id
     WHERE p.match_id = $1 GROUP BY u.id, u.name
     ORDER BY score DESC, exact DESC, u.name LIMIT $2`,
    [matchId, limit],
  )
}

// Chat ----------------------------------------------------------------------

const toChat = (r: any): ChatMessage => ({ id: r.id, matchId: r.match_id, userId: r.user_id, name: r.name, text: r.text, createdAt: iso(r.created_at) })

export async function insertChat(q: Queryable, matchId: string, user: { id: string; name: string }, text: string): Promise<ChatMessage> {
  const [row] = await q.query('INSERT INTO chat_messages (match_id, user_id, text) VALUES ($1, $2, $3) RETURNING *', [matchId, user.id, text])
  return toChat({ ...row, name: user.name })
}

export async function recentChat(q: Queryable, matchId: string): Promise<ChatMessage[]> {
  const rows = await q.query(
    `SELECT c.*, u.name FROM chat_messages c JOIN users u ON u.id = c.user_id
     WHERE c.match_id = $1 ORDER BY c.created_at DESC LIMIT 50`, [matchId],
  )
  return rows.reverse().map(toChat)
}

// Innings summaries ---------------------------------------------------------

export const saveSummary = (q: Queryable, s: InningsSummary) =>
  q.query(
    `INSERT INTO innings_summaries (match_id, innings, headline, highlights, source) VALUES ($1, $2, $3, $4::text::jsonb, $5)
     ON CONFLICT (match_id, innings) DO NOTHING`,
    [s.matchId, s.innings, s.headline, JSON.stringify(s.highlights), s.source],
  )

export async function gameSummaries(q: Queryable, matchId: string, innings: number): Promise<InningsSummary[]> {
  const first = firstInningsOfGame(innings)
  const rows = await q.query(
    'SELECT * FROM innings_summaries WHERE match_id = $1 AND innings BETWEEN $2 AND $2 + 1 ORDER BY innings', [matchId, first],
  )
  return rows.map((r) => ({ matchId: r.match_id, innings: r.innings, headline: r.headline, highlights: r.highlights, source: r.source }))
}

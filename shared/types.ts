export type ExtraType = 'wide' | 'noball' | 'bye' | 'legbye'
export type WicketKind = 'bowled' | 'caught' | 'lbw' | 'stumped' | 'run out'
export type Bucket = '0-5' | '6-10' | '11+'
export type Role = 'fan' | 'admin'

/** One delivery. `over` and `ball` are 1-based; `ball` is the legal ball being attempted. */
export interface Ball {
  matchId: string
  seq: number
  /** Never repeats within a match id. In the looping demo, game 2 is innings 3 and 4. */
  innings: number
  over: number
  ball: number
  battingTeam: string
  bowlingTeam: string
  striker: string
  nonStriker: string
  bowler: string
  /** Total runs added by this delivery: batterRuns + extras. */
  runs: number
  batterRuns: number
  extras: number
  extraType: ExtraType | null
  isLegal: boolean
  isWicket: boolean
  wicketKind: WicketKind | null
  playerOut: string | null
  fielder: string | null
  /** Who faces next; null once the innings is over. */
  nextStriker: string | null
  nextNonStriker: string | null
  overComplete: boolean
  inningsComplete: boolean
  target: number | null
  /** Score after this delivery. */
  score: { runs: number; wickets: number; legalBalls: number; overs: string; runRate: number }
  commentary: string | null
  createdAt: string
}

export interface MatchSummary {
  id: string
  title: string
  venue: string
  teams: [string, string]
  oversPerInnings: number
  loops: boolean
  status: 'upcoming' | 'live' | 'completed'
  running: boolean
  lastSeq: number
  /** Pass as `since` to receive every ball of the game in progress. */
  gameStartSeq: number
  innings: number
  battingTeam: string | null
  score: Ball['score'] | null
}

export interface ChatMessage {
  id: string
  matchId: string
  userId: string
  name: string
  text: string
  createdAt: string
}

export interface LeaderboardRow {
  rank: number
  userId: string
  name: string
  score: number
  predictions: number
  exact: number
}

export interface Prediction {
  id: string
  matchId: string
  innings: number
  over: number
  bucket: Bucket
  status: 'open' | 'scored' | 'void'
  points: number
  actualRuns: number | null
}

export interface InningsSummary {
  matchId: string
  innings: number
  headline: string
  highlights: string[]
  source: 'ai' | 'rules'
}

export interface User {
  id: string
  email: string
  name: string
  role: Role
}

export type ServerMessage =
  | { type: 'hello'; matchId: string; lastSeq: number }
  | (Ball & { type: 'ball' })
  | { type: 'commentary'; matchId: string; seq: number; text: string; source: 'ai' | 'rules' }
  | { type: 'chat'; message: ChatMessage }
  | { type: 'leaderboard'; matchId: string; rows: LeaderboardRow[]; settled: { innings: number; over: number; runs: number; bucket: Bucket } }
  | ({ type: 'innings_summary' } & InningsSummary)

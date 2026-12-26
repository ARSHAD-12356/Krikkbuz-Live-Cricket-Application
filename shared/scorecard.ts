import type { Ball, Bucket, MatchSummary } from './types.ts'

export const BUCKETS: Bucket[] = ['0-5', '6-10', '11+']

export const oversText = (legalBalls: number) => `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`

const round2 = (n: number) => Math.round(n * 100) / 100

/** Runs per six legal balls. */
export const rate = (runs: number, legalBalls: number) => (legalBalls ? round2((runs * 6) / legalBalls) : 0)

export function bucketFor(runs: number): Bucket {
  return runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+'
}

/** 10 for the exact bucket, 3 for a neighbouring one, otherwise 0. */
export function pointsFor(guess: Bucket, actual: Bucket): number {
  const distance = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(actual))
  return distance === 0 ? 10 : distance === 1 ? 3 : 0
}

/** Innings come in pairs: 1-2 is the first game, 3-4 the next loop of the demo, and so on. */
export const firstInningsOfGame = (innings: number) => (innings % 2 === 1 ? innings : innings - 1)

/** The next over nobody has bowled a ball of yet, or null when the match has none left. */
export function nextOpenOver(
  last: Pick<Ball, 'innings' | 'over' | 'inningsComplete'> | null | undefined,
  match: Pick<MatchSummary, 'oversPerInnings' | 'loops'>,
): { innings: number; over: number } | null {
  if (!last) return { innings: 1, over: 1 }
  if (!last.inningsComplete && last.over < match.oversPerInnings) return { innings: last.innings, over: last.over + 1 }
  if (last.innings % 2 === 0 && !match.loops) return null
  return { innings: last.innings + 1, over: 1 }
}

export interface BatterLine {
  name: string
  runs: number
  balls: number
  fours: number
  sixes: number
  strikeRate: number
  out: string | null
}

export interface BowlerLine {
  name: string
  legalBalls: number
  overs: string
  runs: number
  wickets: number
  economy: number
}

export interface InningsCard {
  innings: number
  battingTeam: string
  bowlingTeam: string
  runs: number
  wickets: number
  legalBalls: number
  overs: string
  runRate: number
  target: number | null
  complete: boolean
  extras: { total: number; wide: number; noball: number; bye: number; legbye: number }
  batters: BatterLine[]
  bowlers: BowlerLine[]
  fallOfWickets: { wicket: number; runs: number; overs: string; player: string }[]
  overRuns: { over: number; runs: number; wickets: number; complete: boolean }[]
  striker: string | null
  nonStriker: string | null
  bowler: string
  partnership: { runs: number; balls: number }
}

function dismissal(b: Ball): string {
  switch (b.wicketKind) {
    case 'caught': return `c ${b.fielder} b ${b.bowler}`
    case 'stumped': return `st ${b.fielder} b ${b.bowler}`
    case 'lbw': return `lbw b ${b.bowler}`
    case 'run out': return `run out (${b.fielder})`
    default: return `b ${b.bowler}`
  }
}

/** Folds the deliveries of ONE innings into a scorecard. Everything shown or answered comes from here. */
export function buildInnings(balls: Ball[]): InningsCard | null {
  const first = balls[0]
  if (!first) return null
  const batters = new Map<string, BatterLine>()
  const bowlers = new Map<string, BowlerLine>()
  const batter = (name: string) => {
    let line = batters.get(name)
    if (!line) batters.set(name, (line = { name, runs: 0, balls: 0, fours: 0, sixes: 0, strikeRate: 0, out: null }))
    return line
  }
  const card: InningsCard = {
    innings: first.innings, battingTeam: first.battingTeam, bowlingTeam: first.bowlingTeam,
    runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', runRate: 0, target: first.target, complete: false,
    extras: { total: 0, wide: 0, noball: 0, bye: 0, legbye: 0 },
    batters: [], bowlers: [], fallOfWickets: [], overRuns: [],
    striker: null, nonStriker: null, bowler: first.bowler, partnership: { runs: 0, balls: 0 },
  }
  for (const b of balls) {
    const s = batter(b.striker)
    batter(b.nonStriker)
    let w = bowlers.get(b.bowler)
    if (!w) bowlers.set(b.bowler, (w = { name: b.bowler, legalBalls: 0, overs: '0.0', runs: 0, wickets: 0, economy: 0 }))

    card.runs += b.runs
    card.partnership.runs += b.runs
    if (b.isLegal) { card.legalBalls++; w.legalBalls++ }
    if (b.extraType !== 'wide') { s.balls++; card.partnership.balls++ } // a no-ball counts as faced, a wide does not
    s.runs += b.batterRuns
    if (b.batterRuns === 4) s.fours++
    if (b.batterRuns === 6) s.sixes++
    if (b.extraType) { card.extras[b.extraType] += b.extras; card.extras.total += b.extras }
    // Byes and leg-byes are not charged to the bowler.
    w.runs += b.batterRuns + (b.extraType === 'wide' || b.extraType === 'noball' ? b.extras : 0)

    let over = card.overRuns.at(-1)
    if (over?.over !== b.over) card.overRuns.push((over = { over: b.over, runs: 0, wickets: 0, complete: false }))
    over.runs += b.runs
    over.complete = b.overComplete

    if (b.isWicket && b.playerOut) {
      card.wickets++
      over.wickets++
      if (b.wicketKind !== 'run out') w.wickets++
      batter(b.playerOut).out = dismissal(b)
      card.fallOfWickets.push({ wicket: card.wickets, runs: card.runs, overs: oversText(card.legalBalls), player: b.playerOut })
      card.partnership = { runs: 0, balls: 0 }
    }
    card.striker = b.nextStriker
    card.nonStriker = b.nextNonStriker
    card.bowler = b.bowler
    card.complete = b.inningsComplete
  }
  if (card.striker) batter(card.striker)
  if (card.nonStriker) batter(card.nonStriker)
  card.overs = oversText(card.legalBalls)
  card.runRate = rate(card.runs, card.legalBalls)
  card.batters = [...batters.values()].map((l) => ({ ...l, strikeRate: l.balls ? round2((l.runs * 100) / l.balls) : 0 }))
  card.bowlers = [...bowlers.values()].map((l) => ({ ...l, overs: oversText(l.legalBalls), economy: rate(l.runs, l.legalBalls) }))
  return card
}

/** Splits the balls of one game (one or two innings) into scorecards. */
export function buildGame(balls: Ball[]): InningsCard[] {
  const byInnings = new Map<number, Ball[]>()
  for (const b of balls) {
    const list = byInnings.get(b.innings)
    if (list) list.push(b)
    else byInnings.set(b.innings, [b])
  }
  return [...byInnings.values()].map((l) => buildInnings(l)!)
}

/** Result line for a finished pair of innings, or null while play continues. */
export function gameResult(cards: InningsCard[]): string | null {
  const [a, b] = cards
  if (!a || !b?.complete) return null
  if (b.runs > a.runs) {
    const left = 10 - b.wickets
    return `${b.battingTeam} won by ${left} wicket${left === 1 ? '' : 's'}`
  }
  if (a.runs > b.runs) return `${a.battingTeam} won by ${a.runs - b.runs} run${a.runs - b.runs === 1 ? '' : 's'}`
  return 'Match tied'
}

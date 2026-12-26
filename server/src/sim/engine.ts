import { oversText, rate } from '../../../shared/scorecard.ts'
import type { Ball, ExtraType, WicketKind } from '../../../shared/types.ts'

export interface Team { name: string; players: string[] }

export interface SimState {
  innings: number
  batting: 0 | 1
  striker: string
  nonStriker: string
  nextBatter: number
  bowler: string
  lastBowler: string | null
  bowlerOvers: Record<string, number>
  over: number
  legalInOver: number
  runs: number
  wickets: number
  target: number | null
  freeHit: boolean
}

export type NewBall = Omit<Ball, 'seq' | 'matchId' | 'createdAt' | 'commentary'>
type Rng = () => number

const BOWLERS_FROM = 5 // players 6-11 bowl

export function startInnings(teams: [Team, Team], innings: number, batting: 0 | 1, target: number | null): SimState {
  const order = teams[batting].players
  return {
    innings, batting, striker: order[0], nonStriker: order[1], nextBatter: 2,
    bowler: teams[batting === 0 ? 1 : 0].players[10], lastBowler: null, bowlerOvers: {},
    over: 1, legalInOver: 0, runs: 0, wickets: 0, target, freeHit: false,
  }
}

function pick<T>(rng: Rng, options: readonly (readonly [T, number])[]): T {
  const total = options.reduce((sum, [, weight]) => sum + weight, 0)
  let roll = rng() * total
  for (const [value, weight] of options) if ((roll -= weight) < 0) return value
  return options[options.length - 1][0]
}

const OUTCOMES = [
  ['0', 32], ['1', 34], ['2', 8], ['3', 1], ['4', 12], ['6', 6],
  ['wicket', 5.5], ['wide', 3.5], ['noball', 1], ['bye', 0.8], ['legbye', 1.7],
] as const
const WICKETS = [['caught', 55], ['bowled', 20], ['lbw', 13], ['run out', 7], ['stumped', 5]] as const

/** Bowls one delivery. Pure: same state and rng give the same ball. */
export function bowl(state: SimState, teams: [Team, Team], oversPerInnings: number, rng: Rng = Math.random): { ball: NewBall; state: SimState } {
  const s: SimState = { ...state, bowlerOvers: { ...state.bowlerOvers } }
  const batTeam = teams[s.batting]
  const bowlTeam = teams[s.batting === 0 ? 1 : 0]
  const { striker, nonStriker, bowler } = s

  let outcome = pick(rng, OUTCOMES)
  if (outcome === 'wicket' && s.freeHit) outcome = '1'

  let batterRuns = 0
  let extras = 0
  let ran = 0 // runs physically run, which decide who is on strike
  let extraType: ExtraType | null = null
  let wicketKind: WicketKind | null = null
  let playerOut: string | null = null
  let fielder: string | null = null

  if (outcome === 'wide') {
    extraType = 'wide'
    extras = 1
  } else if (outcome === 'noball') {
    extraType = 'noball'
    extras = 1
    batterRuns = pick(rng, [[0, 5], [1, 3], [4, 1], [6, 1]] as const)
    ran = batterRuns
  } else if (outcome === 'bye' || outcome === 'legbye') {
    extraType = outcome
    extras = ran = pick(rng, [[1, 8], [2, 1], [4, 1]] as const)
  } else if (outcome === 'wicket') {
    wicketKind = pick(rng, WICKETS)
    playerOut = wicketKind === 'run out' && rng() < 0.5 ? nonStriker : striker
    if (wicketKind === 'stumped') fielder = bowlTeam.players[4] // the keeper
    else if (wicketKind === 'caught' || wicketKind === 'run out') {
      const others = bowlTeam.players.filter((p) => p !== bowler)
      fielder = others[Math.floor(rng() * others.length)]
    }
  } else {
    batterRuns = ran = Number(outcome)
  }

  const isLegal = extraType !== 'wide' && extraType !== 'noball'
  const over = s.over
  const ballNo = s.legalInOver + 1
  s.runs += batterRuns + extras
  if (isLegal) s.legalInOver++
  if (extraType === 'noball') s.freeHit = true
  else if (isLegal) s.freeHit = false

  if (playerOut) {
    s.wickets++
    const incoming = batTeam.players[s.nextBatter++]
    if (playerOut === striker) s.striker = incoming
    else s.nonStriker = incoming
  }
  if (ran % 2 === 1) [s.striker, s.nonStriker] = [s.nonStriker, s.striker]

  const overComplete = s.legalInOver === 6
  const legalBalls = (over - 1) * 6 + s.legalInOver
  const inningsComplete =
    s.wickets === 10 || (overComplete && over === oversPerInnings) || (s.target !== null && s.runs >= s.target)

  if (overComplete && !inningsComplete) {
    ;[s.striker, s.nonStriker] = [s.nonStriker, s.striker]
    s.bowlerOvers[bowler] = (s.bowlerOvers[bowler] ?? 0) + 1
    s.lastBowler = bowler
    // Fewest overs first, never two in a row: keeps every bowler inside the one-fifth quota.
    s.bowler = bowlTeam.players
      .slice(BOWLERS_FROM)
      .filter((p) => p !== bowler)
      .sort((a, b) => (s.bowlerOvers[a] ?? 0) - (s.bowlerOvers[b] ?? 0))[0]
    s.over++
    s.legalInOver = 0
  }

  const ball: NewBall = {
    innings: s.innings, over, ball: ballNo,
    battingTeam: batTeam.name, bowlingTeam: bowlTeam.name,
    striker, nonStriker, bowler,
    runs: batterRuns + extras, batterRuns, extras, extraType, isLegal,
    isWicket: playerOut !== null, wicketKind, playerOut, fielder,
    nextStriker: inningsComplete ? null : s.striker,
    nextNonStriker: inningsComplete ? null : s.nonStriker,
    overComplete, inningsComplete, target: s.target,
    score: { runs: s.runs, wickets: s.wickets, legalBalls, overs: oversText(legalBalls), runRate: rate(s.runs, legalBalls) },
  }
  return { ball, state: s }
}

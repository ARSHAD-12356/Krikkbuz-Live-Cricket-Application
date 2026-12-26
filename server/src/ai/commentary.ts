import type { Ball } from '../../../shared/types.ts'
import type { Llm } from './llm.ts'

const variant = (ball: Ball, lines: string[]) => lines[ball.seq % lines.length]

/** Commentary from fixed sentences. Used without an LLM, when it is slow, and when its line fails the check. */
export function ruleCommentary(b: Ball): string {
  const { striker: s, bowler: w } = b
  if (b.isWicket) {
    switch (b.wicketKind) {
      case 'caught': return variant(b, [`Caught! ${b.fielder} holds on and ${b.playerOut} has to go, ${w} the bowler.`, `In the air and taken by ${b.fielder}. ${w} removes ${b.playerOut}.`])
      case 'bowled': return variant(b, [`Bowled! ${w} gets through ${b.playerOut} and hits the stumps.`, `${b.playerOut} misses, ${w} hits. Stumps rattled.`])
      case 'lbw': return `Trapped in front! ${b.playerOut} is lbw to ${w}.`
      case 'stumped': return `${b.playerOut} is out of the crease and ${b.fielder} whips off the bails. ${w} has the wicket.`
      default: return `Run out! ${b.fielder} beats ${b.playerOut} to the crease.`
    }
  }
  if (b.extraType === 'wide') return variant(b, [`${w} strays too wide of ${s}. Extra run.`, `Wide from ${w}, and it has to be bowled again.`])
  if (b.extraType === 'noball') {
    return b.batterRuns ? `No-ball from ${w}, and ${s} takes ${b.batterRuns} off it as well.` : `${w} oversteps. No-ball, and ${s} has a free hit coming.`
  }
  if (b.extraType) return `Past the bat of ${s}: ${b.extras} ${b.extraType === 'bye' ? 'bye' : 'leg-bye'}${b.extras === 1 ? '' : 's'} off ${w}.`
  switch (b.batterRuns) {
    case 6: return variant(b, [`Six! ${s} launches ${w} over the rope.`, `${s} gets all of that one. Six off ${w}.`, `Up, over and gone. ${s} takes ${w} for six.`])
    case 4: return variant(b, [`Four! ${s} finds the gap off ${w}.`, `${s} times it well and ${w} watches it reach the rope for four.`, `Cracked away by ${s}. Four more off ${w}.`])
    case 0: return variant(b, [`${w} to ${s}, no run.`, `Dot ball. ${w} keeps ${s} quiet.`, `${s} defends, nothing doing off ${w}.`])
    case 1: return variant(b, [`${s} works ${w} away for a single.`, `Quick single for ${s} off ${w}.`, `${s} nudges ${w} and takes one.`])
    default: return `${s} places it off ${w} and they run ${b.batterRuns}.`
  }
}

const WORD_NUMBERS: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const MILESTONES = /\b(fifty|fifties|century|centuries|hundred|hat-?trick|maiden|record|milestone|duck|partnership|target|chase|powerplay|debut)\b/i

/** True only if the line says nothing the ball's own data does not. */
export function commentaryIsGrounded(line: unknown, b: Ball): line is string {
  if (typeof line !== 'string') return false
  const text = line.trim()
  if (text.length < 10 || text.length > 200 || text.includes('\n') || MILESTONES.test(text)) return false
  const names = new Set([b.striker, b.nonStriker, b.bowler, b.fielder, b.playerOut, b.battingTeam, b.bowlingTeam].filter(Boolean).join(' ').split(' '))
  // Names are checked separately below, so "Vik Six" would not count as a number.
  const plain = text.split(/(?<=\W)|(?=\W)/).filter((w) => !names.has(w)).join('')
  const allowed = new Set([b.runs, b.batterRuns, b.extras])
  for (const n of plain.match(/\d+(\.\d+)?/g) ?? []) if (!allowed.has(Number(n))) return false
  for (const w of plain.toLowerCase().match(/[a-z]+/g) ?? []) if (WORD_NUMBERS[w] !== undefined && !allowed.has(WORD_NUMBERS[w])) return false
  const saysOut = /\b(out|wicket|bowled|caught|lbw|stumped|dismissed|gone)\b/i.test(text)
  if (saysOut !== b.isWicket) return false
  if (/\b(boundary|rope)\b/i.test(text) && b.batterRuns < 4) return false
  // Any capitalised word inside a sentence must come from a name on this ball.
  for (const m of text.matchAll(/(?<=[a-z,;:]\s)([A-Z][a-z]+)/g)) if (!names.has(m[1])) return false
  return true
}

const SYSTEM = `You write one line of live cricket commentary, at most 25 words, for the single delivery given as JSON.
Use only facts in that JSON. Do not mention the score, totals, milestones, field positions, pitch or weather, or anyone not named in it.
Do not use any number except the runs from this delivery. Only say a batter is out if isWicket is true.
Reply as JSON: {"line": "..."}`

export async function writeCommentary(llm: Llm | null, b: Ball): Promise<{ text: string; source: 'ai' | 'rules' }> {
  if (llm) {
    const facts = {
      striker: b.striker, bowler: b.bowler, runs: b.runs, batterRuns: b.batterRuns, extras: b.extras, extraType: b.extraType,
      isWicket: b.isWicket, wicketKind: b.wicketKind, playerOut: b.playerOut, fielder: b.fielder,
    }
    const reply = await llm.json(SYSTEM, JSON.stringify(facts), 6000)
    if (commentaryIsGrounded(reply?.line, b)) return { text: reply.line.trim(), source: 'ai' }
  }
  return { text: ruleCommentary(b), source: 'rules' }
}

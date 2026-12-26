import type { InningsCard } from '../../../shared/scorecard.ts'
import type { InningsSummary } from '../../../shared/types.ts'
import type { Llm } from './llm.ts'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** Three sentences built from the scorecard. These are the facts; an LLM may only reword them. */
export function summaryFacts(c: InningsCard): { headline: string; highlights: string[] } {
  const bat = [...c.batters].sort((a, b) => b.runs - a.runs || a.balls - b.balls)[0]
  const bowl = [...c.bowlers].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs)[0]
  const over = [...c.overRuns].sort((a, b) => b.runs - a.runs)[0]
  return {
    headline: `${c.battingTeam} finish on ${c.runs}/${c.wickets} in ${c.overs} overs`,
    highlights: [
      `${bat.name} top-scored with ${bat.runs} off ${plural(bat.balls, 'ball')}.`,
      `${bowl.name} was the pick of the bowlers with ${bowl.wickets}/${bowl.runs} from ${bowl.overs} overs.`,
      `Over ${over.over} was the most expensive, going for ${plural(over.runs, 'run')}.`,
    ],
  }
}

const numbers = (s: string) => (s.match(/\d+(\.\d+)?/g) ?? []).sort().join('|')

/** A rewording must keep exactly the same numbers and the same player. */
export function rewordingIsFaithful(fact: string, line: unknown, names: string[]): line is string {
  if (typeof line !== 'string' || line.length > 200) return false
  const SPELLED = /\b(two|three|four|five|six|seven|eight|nine|ten|fifty|century|hundred|hat-?trick|maiden)\b/i
  return numbers(fact) === numbers(line) && !SPELLED.test(line) && names.every((n) => fact.includes(n) === line.includes(n))
}

const SYSTEM = `Reword each of the 3 cricket facts as a lively sentence of at most 22 words.
Keep every number written as digits and every full name exactly as given. Add no new facts, numbers or names.
Reply as JSON: {"highlights": ["...", "...", "..."]} in the same order.`

export async function writeSummary(llm: Llm | null, matchId: string, card: InningsCard): Promise<InningsSummary> {
  const facts = summaryFacts(card)
  const base = { matchId, innings: card.innings, headline: facts.headline }
  const reply = llm ? await llm.json(SYSTEM, JSON.stringify(facts.highlights), 10_000) : null
  const names = [...card.batters, ...card.bowlers].map((p) => p.name)
  const lines = Array.isArray(reply?.highlights) ? reply.highlights : []
  const reworded = facts.highlights.map((f, i) => (rewordingIsFaithful(f, lines[i], names) ? (lines[i] as string).trim() : null))
  return {
    ...base,
    highlights: facts.highlights.map((f, i) => reworded[i] ?? f),
    source: reworded.some(Boolean) ? 'ai' : 'rules',
  }
}

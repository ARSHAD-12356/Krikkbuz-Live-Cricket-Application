import { describe, expect, it, vi } from 'vitest'
import { answerQuery, askMatch, parseByRules, REFUSAL, type MatchData } from '../server/src/ai/ask.ts'
import { commentaryIsGrounded, ruleCommentary, writeCommentary } from '../server/src/ai/commentary.ts'
import { createLlm, type Llm } from '../server/src/ai/llm.ts'
import { rulesBlock, shouldBlock } from '../server/src/ai/moderation.ts'
import { rewordingIsFaithful, writeSummary } from '../server/src/ai/summary.ts'
import { buildGame } from '../shared/scorecard.ts'
import { makeBall } from './helpers.ts'

const reply = (value: any): Llm => ({ json: async () => value })
const balls = [
  makeBall({ seq: 1, batterRuns: 6 }),
  makeBall({ seq: 2, ball: 2, batterRuns: 1, nextStriker: 'Bob Two', nextNonStriker: 'Ann One' }),
  makeBall({ seq: 3, ball: 3, striker: 'Bob Two', nonStriker: 'Ann One', isWicket: true, wicketKind: 'bowled', playerOut: 'Bob Two', nextStriker: 'Dee Four', nextNonStriker: 'Ann One' }),
]
const data: MatchData = {
  balls, cards: buildGame(balls), players: ['Ann One', 'Bob Two', 'Dee Four', 'Cat Three'],
  match: { id: 'm', title: 'A v B', venue: 'Park', teams: ['A', 'B'], oversPerInnings: 10, loops: false, status: 'live', running: true, lastSeq: 3, gameStartSeq: 0, innings: 1, battingTeam: 'A', score: balls[2].score },
}
const ask = (q: string, llm: Llm | null = null) => askMatch(llm, q, data)

describe('ask the match', () => {
  it('answers from stored stats', async () => {
    expect(await ask('who is the top scorer?')).toBe('Ann One is the top scorer in this match with 7 not out off 2 balls (0 fours, 1 six).')
    expect(await ask('Who has taken the most wickets?')).toContain('Cat Three leads the bowling in this match with 1 wicket for 7 runs')
    expect(await ask("what's the score")).toBe('A are 7/1 after 0.3 overs.')
    expect(await ask('how did Bob do')).toContain('Bob Two has 0 runs off 1 ball')
    expect(await ask('how many runs in over 1')).toContain('7 runs and 1 wicket so far')
    expect(await ask('how many runs in over 9')).toBe('Over 9 has not been bowled in this match.')
    expect(await ask('how many sixes?')).toBe('A have hit 1 six.')
  })
  it('refuses what the data cannot answer', async () => {
    for (const q of ['who will win?', 'who won the 2011 world cup?', "what is the captain's salary", 'will it rain', 'what is the capital of France', 'who was top scorer last year']) {
      expect(await ask(q), q).toBe(REFUSAL)
    }
  })
  it('never passes on a number the model wrote', async () => {
    const lying = reply({ intent: 'top_scorer', answer: 'Ann One has 999', runs: 999 })
    expect(await ask('who is the top scorer?', lying)).toContain('with 7 not out')
    expect(await ask('x', reply({ intent: 'player', player: 'Someone Else' }))).toBe(REFUSAL)
    expect(await ask('who is the top scorer?', reply({ intent: 'made_up' }))).toContain('with 7 not out')
    expect(await ask('who is the top scorer?', reply(null))).toContain('with 7 not out')
  })
  it('says so when nothing has been bowled', () => {
    expect(answerQuery(parseByRules('top scorer', []), { ...data, balls: [], cards: [] })).toContain('No balls have been bowled')
  })
})

describe('commentary', () => {
  const six = makeBall({ batterRuns: 6 })
  it('accepts a grounded line and rejects invented facts', () => {
    expect(commentaryIsGrounded('Ann One smashes Cat Three over the rope for six!', six)).toBe(true)
    for (const line of ['Ann One brings up a fifty with a six!', 'Ann One hits a six, now on 84.', 'Four runs for Ann One!', 'Ann One is out, caught in the deep!', 'A six by Ann, just like Tendulkar used to.', 42]) {
      expect(commentaryIsGrounded(line, six), String(line)).toBe(false)
    }
  })
  it('falls back to rules when the model invents or fails', async () => {
    expect((await writeCommentary(reply({ line: 'Ann One reaches 100 with a six!' }), six)).source).toBe('rules')
    expect((await writeCommentary(reply(null), six)).source).toBe('rules')
    expect((await writeCommentary(reply({ line: 'Ann One launches Cat Three for six!' }), six)).source).toBe('ai')
  })
  it('has a grounded rule-based line for every outcome', () => {
    const outcomes = [
      ...[0, 1, 2, 3, 4, 6].map((batterRuns) => ({ batterRuns })),
      { extraType: 'wide', extras: 1 }, { extraType: 'noball', extras: 1 }, { extraType: 'noball', extras: 1, batterRuns: 4 }, { extraType: 'bye', extras: 1 }, { extraType: 'legbye', extras: 2 },
      ...['bowled', 'caught', 'lbw', 'stumped', 'run out'].map((wicketKind) => ({ isWicket: true, wicketKind, playerOut: 'Ann One', fielder: 'Eve Five' })),
    ]
    for (const o of outcomes) for (const seq of [1, 2, 3, 4, 5, 6]) expect(ruleCommentary(makeBall({ ...(o as object), seq }))).not.toMatch(/undefined|null/)
  })
})

describe('innings summary', () => {
  it('keeps the facts when a rewording changes a number or a player', async () => {
    const fact = 'Ann One top-scored with 7 off 2 balls.'
    expect(rewordingIsFaithful(fact, 'A quickfire 7 off 2 from Ann One lit it up.', ['Ann One', 'Bob Two'])).toBe(true)
    expect(rewordingIsFaithful(fact, 'A quickfire 70 off 2 from Ann One.', ['Ann One', 'Bob Two'])).toBe(false)
    expect(rewordingIsFaithful(fact, 'A quickfire 7 off 2 from Bob Two.', ['Ann One', 'Bob Two'])).toBe(false)
    const summary = await writeSummary(reply({ highlights: ['Ann One made 500.', 'nonsense', 3] }), 'm', data.cards[0])
    expect(summary).toMatchObject({ source: 'rules', highlights: { length: 3 } })
    expect(summary.highlights[0]).toBe(fact)
  })
})

describe('moderation', () => {
  it('blocks abuse, including disguised spelling', () => {
    for (const t of ['you are a fucking idiot', 'f.u.c.k this', 'FUUUUCK off', 'you are so stupid', 'sh1t up you b1tch', 'I will kill you', 'kys', 'saala chutiya', 'shut up']) expect(rulesBlock(t), t).toBe(true)
  })
  it('allows ordinary cricket talk', () => {
    for (const t of ['What a killer delivery!', 'He smashed that for six', 'Kill the run rate here', 'Great assist from Cook', 'That was a dumb shot', 'You beauty!', 'Beat the keeper all ends up', 'Rubbish over, they need 40 from 18']) expect(rulesBlock(t), t).toBe(false)
  })
  it('uses the model for the rest and survives its failure', async () => {
    expect(await shouldBlock(reply({ block: true }), 'subtle insult')).toBe(true)
    expect(await shouldBlock(reply(null), 'hello all')).toBe(false)
  })
})

describe('LLM client', () => {
  it('stops calling for a while after a rate limit', async () => {
    const fetchFn = vi.fn(async () => new Response('{}', { status: 429 }))
    const llm = createLlm({ provider: 'groq', apiKey: 'k', model: 'm' }, fetchFn as any)!
    expect(await llm.json('s', 'u', 100)).toBeNull()
    expect(await llm.json('s', 'u', 100)).toBeNull()
    expect(fetchFn).toHaveBeenCalledTimes(1)
  })
})

import { gameResult, rate, type InningsCard } from '../../shared/scorecard.ts'
import type { Ball, MatchSummary } from '../../shared/types.ts'
import { inningsName } from './ui.tsx'

function Plates({ value, size }: { value: string | number; size: 'xl' | 'sm' }) {
  if (size === 'sm') return <span key={value} className="plate plate-sm plate-turn">{value}</span>
  return (
    <span className="inline-flex gap-1">
      {[...String(value)].map((d, i, all) => <span key={`${all.length - i}:${d}`} className="plate plate-xl plate-turn">{d}</span>)}
    </span>
  )
}

export function BallMark({ ball }: { ball: Ball }) {
  const extra = { wide: 'wd', noball: 'nb', bye: 'b', legbye: 'lb' }
  const text = ball.isWicket ? 'W' : ball.extraType ? `${ball.runs > 1 ? ball.runs : ''}${extra[ball.extraType]}` : ball.runs === 0 ? '•' : String(ball.runs)
  const look = ball.isWicket ? 'bg-cherry text-plate' : ball.batterRuns >= 4 ? 'bg-willow text-ink' : 'bg-plate text-ink ring-1 ring-inset ring-rule'
  const spoken = ball.isWicket ? 'Wicket' : ball.extraType ? `${ball.runs} ${ball.extraType}` : ball.runs === 0 ? 'No run' : `${ball.runs} run${ball.runs === 1 ? '' : 's'}`
  return (
    <span className={`grid size-9 shrink-0 place-items-center rounded-full font-board text-xl font-bold leading-none ${look}`}>
      <span aria-hidden>{text}</span><span className="sr-only">{spoken}</span>
    </span>
  )
}

function situation(match: MatchSummary, cards: InningsCard[]): string {
  const card = cards.at(-1)!
  const result = gameResult(cards)
  if (result) return result
  if (card.target === null) return card.complete ? `${card.bowlingTeam} need ${card.runs + 1} to win` : `Run rate ${card.runRate.toFixed(2)}`
  const need = card.target - card.runs
  const left = match.oversPerInnings * 6 - card.legalBalls
  return `Need ${need} from ${left} ball${left === 1 ? '' : 's'}, at ${rate(need, left).toFixed(2)} an over (scoring at ${card.runRate.toFixed(2)})`
}

/** `compact` leaves only the score, so the chat and predictions fit on a phone. */
export function Scoreboard({ match, balls, cards, compact }: { match: MatchSummary; balls: Ball[]; cards: InningsCard[]; compact: boolean }) {
  const card = cards.at(-1)
  if (!card) {
    return (
      <section aria-label="Scoreboard" className="bg-board text-plate">
        <div className="mx-auto max-w-6xl px-4 py-10">
          <h1 className="font-board text-4xl font-bold">{match.title}</h1>
          <p className="mt-2 text-board-soft">{match.venue}, {match.oversPerInnings} overs a side. No balls bowled yet.</p>
        </div>
      </section>
    )
  }
  const last = balls.at(-1)!
  const thisOver = balls.filter((b) => b.innings === last.innings && b.over === last.over)
  const crease = [card.striker, card.nonStriker].filter(Boolean).map((n) => card.batters.find((b) => b.name === n)!)
  const bowler = card.bowlers.find((b) => b.name === card.bowler)!
  const other = cards.length > 1 ? cards[0] : null

  return (
    <section aria-label="Scoreboard" className="bg-board text-plate">
      <div className="mx-auto grid max-w-6xl gap-x-12 gap-y-4 px-4 pt-4 pb-5 lg:grid-cols-[auto_1fr] lg:items-end lg:py-7">
        <div>
          <h1 className="font-board text-3xl font-bold leading-tight">{card.battingTeam}</h1>
          <p className="text-board-soft">
            {inningsName(card.innings)}{other ? `, chasing ${other.battingTeam} ${other.runs}/${other.wickets}` : ` v ${card.bowlingTeam}`}
          </p>
          <p className="sr-only">{card.runs} for {card.wickets} after {card.overs} overs</p>
          <div aria-hidden className="mt-3 flex items-end gap-4">
            <Plates value={card.runs} size="xl" />
            <div className="grid grid-cols-[auto_auto] items-center gap-x-3 gap-y-2 pb-0.5 text-board-soft">
              <span>Wickets</span><Plates value={card.wickets} size="sm" />
              <span>Overs</span><Plates value={card.overs} size="sm" />
            </div>
          </div>
        </div>
        <div className={compact ? 'hidden' : 'min-w-0'}>
          <table className="w-full border-collapse">
            <caption className="sr-only">Players at the crease</caption>
            <thead className="text-left text-sm text-board-soft">
              <tr><th className="font-normal">Batting</th><th className="w-14 text-right font-normal">Runs</th><th className="w-14 text-right font-normal">Balls</th></tr>
            </thead>
            <tbody>
              {crease.map((b) => (
                <tr key={b.name} className="border-t border-board-line">
                  <td className="py-1">{b.name}{b.name === card.striker && <span className="text-willow"> on strike</span>}</td>
                  <td className="text-right font-board text-2xl font-bold tabular-nums">{b.runs}</td>
                  <td className="text-right font-board text-2xl tabular-nums text-board-soft">{b.balls}</td>
                </tr>
              ))}
              {crease.length === 0 && <tr className="border-t border-board-line"><td colSpan={3} className="py-1">Innings over</td></tr>}
              <tr className="border-y border-board-line">
                <td className="py-1"><span className="text-board-soft">Bowling </span>{bowler.name}</td>
                <td colSpan={2} className="text-right"><span className="font-board text-2xl font-bold tabular-nums">{bowler.wickets}/{bowler.runs}</span> <span className="text-board-soft">in {bowler.overs}</span></td>
              </tr>
            </tbody>
          </table>
          <p className="mt-3 min-h-[2lh] font-semibold sm:min-h-0">{situation(match, cards)}</p>
          <div className="mt-3 flex min-h-9 items-center gap-3">
            <span className="shrink-0 text-board-soft">Over {last.over}</span>
            <ol aria-label={`Balls in over ${last.over}`} className="flex min-w-0 gap-0.5 overflow-x-auto sm:gap-1.5 [&_span.grid]:size-8 sm:[&_span.grid]:size-9">
              {thisOver.map((b) => <li key={b.seq}><BallMark ball={b} /></li>)}
            </ol>
          </div>
        </div>
      </div>
    </section>
  )
}

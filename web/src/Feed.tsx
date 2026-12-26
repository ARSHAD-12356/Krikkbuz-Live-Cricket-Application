import { useState } from 'react'
import { oversText, type InningsCard } from '../../shared/scorecard.ts'
import type { Ball, InningsSummary } from '../../shared/types.ts'
import { BallMark } from './Scoreboard.tsx'
import { Button, Empty, inningsName } from './ui.tsx'

const PAGE = 40

function Summary({ summary }: { summary: InningsSummary }) {
  return (
    <li className="my-4 rounded-md bg-plate p-4">
      <h3 className="font-board text-2xl font-bold">{summary.headline}</h3>
      <ul className="mt-2 list-disc space-y-1 pl-5">{summary.highlights.map((h) => <li key={h}>{h}</li>)}</ul>
    </li>
  )
}

function Balls({ balls, summaries }: { balls: Ball[]; summaries: InningsSummary[] }) {
  const [count, setCount] = useState(PAGE)
  if (!balls.length) return <Empty>The feed starts with the first ball.</Empty>
  const shown = balls.slice(-count).reverse()
  return (
    <>
      <ol>
        {shown.map((b) => {
          const summary = b.inningsComplete && summaries.find((s) => s.innings === b.innings)
          const over = b.overComplete ? balls.filter((x) => x.innings === b.innings && x.over === b.over).reduce((n, x) => n + x.runs, 0) : null
          return [
            summary && <Summary key={`s${b.seq}`} summary={summary} />,
            over !== null && (
              <li key={`o${b.seq}`} className="mt-3 flex justify-between gap-3 border-b-2 border-board pb-1 font-semibold">
                <span>End of over {b.over}: {over} run{over === 1 ? '' : 's'}</span>
                <span className="tabular-nums">{b.battingTeam} {b.score.runs}/{b.score.wickets}</span>
              </li>
            ),
            <li key={b.seq} className="flex items-start gap-3 border-b border-rule py-2.5">
              <span className="w-10 shrink-0 pt-1.5 font-board text-xl font-bold tabular-nums">{b.over - 1}.{b.ball}</span>
              <BallMark ball={b} />
              <p className={`min-h-9 pt-1 ${b.isWicket ? 'font-semibold' : ''}`}>
                {b.commentary ?? <span className="text-ink-soft">{b.bowler} to {b.striker}</span>}
              </p>
            </li>,
          ]
        })}
      </ol>
      {balls.length > count && <Button kind="quiet" className="mt-4" onClick={() => setCount(count + PAGE)}>Show earlier balls</Button>}
    </>
  )
}

const num = 'px-1.5 py-1.5 text-right tabular-nums'
function Card({ card }: { card: InningsCard }) {
  return (
    <section className="mb-8">
      <h3 className="flex justify-between font-board text-2xl font-bold"><span>{card.battingTeam}</span><span className="tabular-nums">{card.runs}/{card.wickets} ({card.overs})</span></h3>
      <table className="mt-1 w-full">
        <caption className="sr-only">{card.battingTeam} batting, {inningsName(card.innings).toLowerCase()}</caption>
        <thead className="text-sm text-ink-soft"><tr className="border-b-2 border-board"><th className="py-1 text-left font-normal">Batter</th>{['Runs', 'Balls', '4s', '6s', 'Rate'].map((h) => <th key={h} className={`${num} font-normal`}>{h}</th>)}</tr></thead>
        <tbody>{card.batters.map((b) => (
          <tr key={b.name} className="border-b border-rule">
            <td className="py-1.5">{b.name}<span className="block text-sm text-ink-soft">{b.out ?? 'not out'}</span></td>
            <td className={`${num} font-bold`}>{b.runs}</td><td className={num}>{b.balls}</td><td className={num}>{b.fours}</td><td className={num}>{b.sixes}</td><td className={num}>{b.strikeRate.toFixed(0)}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="py-2">Extras {card.extras.total} (wides {card.extras.wide}, no-balls {card.extras.noball}, byes {card.extras.bye}, leg-byes {card.extras.legbye})</p>
      <table className="w-full">
        <caption className="sr-only">{card.bowlingTeam} bowling</caption>
        <thead className="text-sm text-ink-soft"><tr className="border-b-2 border-board"><th className="py-1 text-left font-normal">Bowler</th>{['Overs', 'Runs', 'Wkts', 'Econ'].map((h) => <th key={h} className={`${num} font-normal`}>{h}</th>)}</tr></thead>
        <tbody>{card.bowlers.map((b) => (
          <tr key={b.name} className="border-b border-rule">
            <td className="py-1.5">{b.name}</td><td className={num}>{oversText(b.legalBalls)}</td><td className={num}>{b.runs}</td><td className={`${num} font-bold`}>{b.wickets}</td><td className={num}>{b.economy.toFixed(1)}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  )
}

export function Feed({ balls, cards, summaries }: { balls: Ball[]; cards: InningsCard[]; summaries: InningsSummary[] }) {
  const [view, setView] = useState<'balls' | 'card'>('balls')
  return (
    <>
      <div role="group" aria-label="Match view" className="mb-3 flex gap-5">
        {([['balls', 'Ball by ball'], ['card', 'Scorecard']] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}
            className={`min-h-11 border-b-4 text-lg font-semibold ${view === id ? 'border-cherry' : 'border-transparent text-ink-soft hover:text-ink'}`}>{label}</button>
        ))}
      </div>
      {view === 'balls' ? <Balls balls={balls} summaries={summaries} />
        : cards.length ? [...cards].reverse().map((c) => <Card key={c.innings} card={c} />) : <Empty>The scorecard fills in from the first ball.</Empty>}
    </>
  )
}

import { useCallback, useEffect, useState } from 'react'
import { BUCKETS, nextOpenOver } from '../../shared/scorecard.ts'
import type { Ball, Bucket, MatchSummary, Prediction } from '../../shared/types.ts'
import { api, type Session } from './api.ts'
import { Button, Empty, inningsName, Problem } from './ui.tsx'
import type { Subscribe } from './useMatch.ts'

interface Props { match: MatchSummary; last: Ball | undefined; session: Session | null; subscribe: Subscribe; onSignIn: () => void }

export function Predict({ match, last, session, subscribe, onSignIn }: Props) {
  const [mine, setMine] = useState<Prediction[]>([])
  const [error, setError] = useState<string | null>(null)
  const [sending, setSending] = useState<Bucket | null>(null)
  const token = session?.token
  const next = match.status === 'completed' ? null : nextOpenOver(last, match)

  const load = useCallback(async () => {
    if (!token) return setMine([])
    try { setMine((await api<{ predictions: Prediction[] }>(`/matches/${match.id}/predictions/me`, { token })).predictions) }
    catch (err) { setError((err as Error).message) }
  }, [match.id, token])

  useEffect(() => { void load() }, [load])
  useEffect(() => subscribe((m) => {
    // Spread the refresh out so every fan does not ask at the same instant.
    if (m.type === 'leaderboard') setTimeout(load, Math.random() * 1000)
  }), [subscribe, load])

  const choose = async (bucket: Bucket) => {
    if (!next) return
    if (!token) return onSignIn()
    setSending(bucket)
    setError(null)
    try {
      const { prediction } = await api<{ prediction: Prediction }>(`/matches/${match.id}/predictions`, { token, body: { ...next, bucket } })
      setMine((p) => [prediction, ...p.filter((x) => x.id !== prediction.id)])
    } catch (err) {
      setError((err as Error).message)
    }
    setSending(null)
  }

  const picked = next && mine.find((p) => p.innings === next.innings && p.over === next.over)
  const past = mine.filter((p) => p !== picked)
  return (
    <div>
      {next ? (
        <>
          <h2 className="font-board text-3xl font-bold">How many runs in over {next.over}?</h2>
          <p className="text-ink-soft">{inningsName(next.innings)}. Closes when the over starts, one pick per over.</p>
          <div className="mt-4 grid grid-cols-3 gap-2">
            {BUCKETS.map((b) => (
              <button key={b} type="button" disabled={!!picked || !!sending} aria-pressed={picked?.bucket === b} onClick={() => choose(b)}
                className={`min-h-20 rounded-md font-board text-4xl font-bold ${picked?.bucket === b ? 'bg-cherry text-plate' : `bg-board text-plate ${picked ? 'opacity-35' : 'hover:bg-board-deep'}`}`}>
                {b.replace('-', '–')}
              </button>
            ))}
          </div>
          <p role="status" className="mt-3 min-h-6">{picked ? `You picked ${picked.bucket} runs for over ${picked.over}.` : 'Exact range scores 10 points, the next range scores 3.'}</p>
        </>
      ) : <Empty>There are no more overs to predict in this match.</Empty>}
      {error && <Problem>{error}</Problem>}
      {!session && <Button className="mt-3" onClick={onSignIn}>Sign in to predict</Button>}
      {session && (
        <section className="mt-6">
          <h3 className="border-b-2 border-board pb-1 font-semibold">Your picks</h3>
          {past.length === 0 && <Empty>Your results show here once an over you predicted has been bowled.</Empty>}
          <ul>
            {past.map((p) => (
              <li key={p.id} className="flex justify-between gap-3 border-b border-rule py-2">
                <span>{p.innings % 2 === 1 ? '1st' : '2nd'} innings, over {p.over}: {p.bucket}</span>
                <span className="font-semibold">
                  {p.status === 'open' ? 'In play' : p.status === 'void' ? 'Not bowled' : `${p.actualRuns} run${p.actualRuns === 1 ? '' : 's'}, ${p.points} points`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}

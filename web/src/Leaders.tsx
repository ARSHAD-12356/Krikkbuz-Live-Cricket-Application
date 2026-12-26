import { useCallback, useEffect, useState } from 'react'
import type { LeaderboardRow } from '../../shared/types.ts'
import { api } from './api.ts'
import { Empty, Loading, Problem } from './ui.tsx'
import type { Subscribe } from './useMatch.ts'

export function Leaders({ matchId, userId, subscribe }: { matchId: string; userId?: string; subscribe: Subscribe }) {
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(() => {
    setError(null)
    api<LeaderboardRow[]>(`/matches/${matchId}/leaderboard`).then(setRows, (e) => setError(e.message))
  }, [matchId])
  useEffect(load, [load])
  useEffect(() => subscribe((m) => { if (m.type === 'leaderboard') setRows(m.rows) }), [subscribe])

  return (
    <div>
      <h2 className="font-board text-3xl font-bold">Leaderboard</h2>
      {error ? <Problem onRetry={load}>{error}</Problem>
        : !rows ? <Loading label="Loading the leaderboard…" />
        : rows.length === 0 ? <Empty>Nobody has predicted yet. Pick a range for the next over to go top.</Empty>
        : (
          <table className="mt-2 w-full">
            <thead className="text-sm text-ink-soft"><tr className="border-b-2 border-board"><th className="w-10 py-1 text-left font-normal">Rank</th><th className="pl-2 text-left font-normal">Fan</th><th className="text-right font-normal">Exact</th><th className="text-right font-normal">Points</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.userId} className={`border-b border-rule ${r.userId === userId ? 'bg-willow/40 font-semibold' : ''}`}>
                <td className="py-2 font-board text-xl font-bold tabular-nums">{r.rank}</td>
                <td className="max-w-0 truncate pl-2">{r.name}{r.userId === userId && ' (you)'}</td>
                <td className="w-16 text-right tabular-nums">{r.exact}/{r.predictions}</td>
                <td className="w-16 text-right font-board text-2xl font-bold tabular-nums">{r.score}</td>
              </tr>
            ))}</tbody>
          </table>
        )}
    </div>
  )
}

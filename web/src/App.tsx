import { useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { buildGame } from '../../shared/scorecard.ts'
import type { MatchSummary } from '../../shared/types.ts'
import { api, readSession, writeSession, type Session } from './api.ts'
import { Ask } from './Ask.tsx'
import { AuthDialog } from './AuthDialog.tsx'
import { Chat } from './Chat.tsx'
import { Feed } from './Feed.tsx'
import { Leaders } from './Leaders.tsx'
import { Predict } from './Predict.tsx'
import { Scoreboard } from './Scoreboard.tsx'
import { Button, Loading, Problem } from './ui.tsx'
import { useMatch, type Connection } from './useMatch.ts'

const TABS = [['feed', 'Match'], ['predict', 'Predict'], ['leaders', 'Leaders'], ['chat', 'Chat'], ['ask', 'Ask']] as const
type Tab = (typeof TABS)[number][0]

const CONNECTION: Record<Connection, string> = { connecting: 'Connecting', live: 'Live', reconnecting: 'Reconnecting', offline: 'Offline' }

function useWide() {
  const query = useMemo(() => window.matchMedia('(min-width: 64rem)'), [])
  const [wide, setWide] = useState(query.matches)
  useEffect(() => {
    const update = () => setWide(query.matches)
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [query])
  return wide
}

function AdminBar({ match, session }: { match: MatchSummary; session: Session }) {
  const [note, setNote] = useState('')
  const run = (body: object, done: string) => api(`/matches/${match.id}/simulate`, { token: session.token, body }).then(() => setNote(done), (e) => setNote(e.message))
  return (
    <div className="border-b border-rule bg-plate">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-2 px-4 py-2">
        <span className="mr-2 font-semibold">Simulator</span>
        {!match.loops && <Button onClick={() => run({ action: 'start' }, 'Match started')}>Start match</Button>}
        {!match.loops && <Button kind="quiet" onClick={() => run({ action: 'stop' }, 'Match paused')}>Pause match</Button>}
        <Button kind="quiet" onClick={() => run({ action: 'ball' }, 'Ball bowled')}>Bowl a ball</Button>
        <span role="status">{note}</span>
      </div>
    </div>
  )
}

export function App() {
  const [matchId, setMatchId] = useState(() => new URLSearchParams(location.search).get('match') ?? 'demo')
  const [matches, setMatches] = useState<MatchSummary[]>([])
  const [session, setSession] = useState<Session | null>(readSession)
  const [authOpen, setAuthOpen] = useState(false)
  const [tab, setTab] = useState<Tab>('feed')
  const wide = useWide()
  const { state, connection, error, subscribe, retry } = useMatch(matchId)

  useEffect(() => { api<MatchSummary[]>('/matches').then(setMatches, () => {}) }, [])
  useEffect(() => {
    if (!session) return
    // Drop a session the server no longer accepts.
    api('/auth/me', { token: session.token }).catch((e) => { if (e.status === 401) signIn(null) })
  }, [session?.token])

  const signIn = (s: Session | null) => { writeSession(s); setSession(s); setAuthOpen(false) }
  const pickMatch = (id: string) => {
    history.replaceState(null, '', id === 'demo' ? '/' : `/?match=${id}`)
    setMatchId(id)
  }

  const cards = useMemo(() => buildGame(state?.balls ?? []), [state?.balls])
  const last = state?.balls.at(-1)
  const announce = last?.isWicket ? `Wicket. ${last.playerOut} is out. ${last.battingTeam} ${last.score.runs} for ${last.score.wickets}.`
    : last?.overComplete ? `End of over ${last.over}. ${last.battingTeam} ${last.score.runs} for ${last.score.wickets}.` : ''

  const tabs = wide ? TABS.slice(1) : TABS
  const active: Tab = wide && tab === 'feed' ? 'predict' : tab
  const onTabKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    const next = tabs[(tabs.findIndex(([id]) => id === active) + step + tabs.length) % tabs.length][0]
    setTab(next)
    document.getElementById(`tab-${next}`)?.focus()
  }

  const signInFirst = () => setAuthOpen(true)
  const panel = state && {
    feed: <Feed balls={state.balls} cards={cards} summaries={state.summaries} />,
    predict: <Predict match={state.match} last={last} session={session} subscribe={subscribe} onSignIn={signInFirst} />,
    leaders: <Leaders matchId={matchId} userId={session?.user.id} subscribe={subscribe} />,
    chat: <Chat matchId={matchId} session={session} subscribe={subscribe} connection={connection} onSignIn={signInFirst} />,
    ask: <Ask matchId={matchId} />,
  }

  return (
    <div className="flex min-h-dvh flex-col">
      <header className="bg-board-deep text-plate">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-4 px-4 py-1.5">
          <span className="font-board text-2xl font-extrabold">Krikbuzz Live</span>
          <span role="status" className="flex items-center gap-2 text-board-soft">
            <span aria-hidden className={`size-2.5 rounded-full ${connection === 'live' ? 'bg-willow' : 'bg-cherry ring-1 ring-plate'}`} />{CONNECTION[connection]}
          </span>
          <div className="ml-auto flex items-center gap-3">
            {session && <span className="hidden max-w-40 truncate sm:inline">{session.user.name}</span>}
            <button type="button" className="min-h-11 font-semibold underline underline-offset-4" onClick={() => (session ? signIn(null) : setAuthOpen(true))}>{session ? 'Sign out' : 'Sign in'}</button>
          </div>
          {matches.length > 1 && (
            <label className="w-full text-board-soft sm:w-auto">
              <span className="sr-only">Match</span>
              <select value={matchId} onChange={(e) => pickMatch(e.target.value)} className="min-h-11 w-full rounded-md bg-board-deep text-plate">
                {matches.map((m) => <option key={m.id} value={m.id}>{m.title}</option>)}
              </select>
            </label>
          )}
        </div>
      </header>

      {!state ? (
        <main className="mx-auto w-full max-w-6xl p-4">{error ? <Problem onRetry={retry}>{error}</Problem> : <Loading label="Loading the match…" />}</main>
      ) : (
        <>
          {connection === 'offline' && <p role="status" className="bg-willow px-4 py-2 text-center font-semibold">You are offline. This is the last score received; missed balls load when you reconnect.</p>}
          <Scoreboard match={state.match} balls={state.balls} cards={cards} compact={!wide && active !== 'feed'} />
          <p aria-live="polite" className="sr-only">{announce}</p>
          {session?.user.role === 'admin' && <AdminBar match={state.match} session={session} />}
          <main className="mx-auto grid w-full max-w-6xl flex-1 gap-12 px-4 pt-4 pb-24 lg:grid-cols-[minmax(0,1fr)_25rem] lg:pb-10">
            {wide && <div>{panel!.feed}</div>}
            <div className="min-w-0">
              <div role="tablist" aria-label="Match sections" onKeyDown={onTabKey}
                className="fixed inset-x-0 bottom-0 z-10 flex border-t border-board-line bg-board-deep pb-[env(safe-area-inset-bottom)] text-plate lg:static lg:mb-5 lg:overflow-hidden lg:rounded-md">
                {tabs.map(([id, label]) => (
                  <button key={id} id={`tab-${id}`} type="button" role="tab" aria-selected={active === id} aria-controls="panel" tabIndex={active === id ? 0 : -1} onClick={() => setTab(id)}
                    className={`min-h-14 flex-1 border-t-4 font-semibold lg:min-h-12 ${active === id ? 'border-willow bg-board' : 'border-transparent text-board-soft hover:text-plate'}`}>{label}</button>
                ))}
              </div>
              <div id="panel" role="tabpanel" aria-labelledby={`tab-${active}`} key={`${matchId}:${active}`}>{panel![active]}</div>
            </div>
          </main>
        </>
      )}
      {authOpen && <AuthDialog onClose={() => setAuthOpen(false)} onDone={signIn} />}
    </div>
  )
}

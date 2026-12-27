import { useCallback, useEffect, useRef, useState } from 'react'
import { firstInningsOfGame } from '../../shared/scorecard.ts'
import type { Ball, InningsSummary, MatchSummary, ServerMessage } from '../../shared/types.ts'
import { api, ApiError, SERVER_URL } from './api.ts'

export type Connection = 'connecting' | 'live' | 'reconnecting' | 'offline'
interface MatchState { match: MatchSummary; balls: Ball[]; summaries: InningsSummary[] }

const cacheKey = (id: string) => `kb:match:${id}`
function readCache(id: string): MatchState | null {
  try { return JSON.parse(localStorage.getItem(cacheKey(id)) ?? 'null') } catch { return null }
}

/** Applies a batch of messages. Only ever appends the next ball, and drops the old game when a new one starts. */
function apply(state: MatchState, messages: ServerMessage[]): MatchState {
  let { balls, summaries } = state
  balls = [...balls]
  for (const m of messages) {
    if (m.type === 'ball') {
      const last = balls.at(-1)
      if (last && m.seq <= last.seq) continue
      if (last && firstInningsOfGame(m.innings) !== firstInningsOfGame(last.innings)) { balls = []; summaries = [] }
      balls.push(m)
    } else if (m.type === 'commentary') {
      const i = balls.findIndex((b) => b.seq === m.seq)
      if (i >= 0) balls[i] = { ...balls[i], commentary: m.text }
    } else if (m.type === 'innings_summary' && !summaries.some((s) => s.innings === m.innings)) {
      summaries = [...summaries, m]
    }
  }
  return { ...state, balls, summaries }
}

export function useMatch(matchId: string) {
  const [state, setState] = useState<MatchState | null>(() => readCache(matchId))
  const [connection, setConnection] = useState<Connection>('connecting')
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const listeners = useRef(new Set<(m: ServerMessage) => void>())

  useEffect(() => {
    let current = readCache(matchId)
    setState(current)
    setError(null)
    setConnection('connecting')
    let socket: WebSocket | null = null
    let closed = false
    let retries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    let queue: ServerMessage[] = []
    let flushTimer: ReturnType<typeof setTimeout> | undefined

    const flush = () => {
      flushTimer = undefined
      if (!current || !queue.length) return
      current = apply(current, queue)
      queue = []
      setState(current)
      try { localStorage.setItem(cacheKey(matchId), JSON.stringify(current)) } catch { /* no offline copy */ }
    }
    const retry = () => {
      if (closed) return
      setConnection(navigator.onLine ? 'reconnecting' : 'offline')
      clearTimeout(timer)
      timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** retries++) * (0.5 + Math.random() / 2))
    }
    const connect = async () => {
      try {
        const fresh = await api<{ match: MatchSummary; summaries: InningsSummary[] }>(`/matches/${matchId}`)
        if (closed) return
        // Keep what we have if it belongs to the game in progress; otherwise start that game from its first ball.
        const lastSeq = current?.balls.at(-1)?.seq ?? 0
        const keep = current && current.match.gameStartSeq === fresh.match.gameStartSeq && lastSeq <= fresh.match.lastSeq && lastSeq > fresh.match.gameStartSeq
        current = { ...fresh, balls: keep ? current!.balls : [] }
        setState(current)
        setError(null)
      } catch (err) {
        if (closed) return
        if (err instanceof ApiError && err.status === 404) { setError(err.message); return }
        if (!current) setError((err as Error).message)
        return retry()
      }
      const since = current.balls.at(-1)?.seq ?? current.match.gameStartSeq
      const url = new URL('/ws', SERVER_URL || location.href)
      url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
      url.search = new URLSearchParams({ matchId, since: String(since) }).toString()
      const ws = (socket = new WebSocket(url))
      ws.onopen = () => { retries = 0; setConnection('live') }
      ws.onmessage = (e) => {
        const message = JSON.parse(e.data) as ServerMessage
        queue.push(message)
        flushTimer ??= setTimeout(flush, 30) // groups a replay into one render
        for (const l of listeners.current) l(message)
      }
      ws.onclose = () => { if (socket === ws) { flush(); retry() } }
    }
    const online = () => { retries = 0; clearTimeout(timer); if (socket?.readyState !== WebSocket.OPEN) void connect() }
    const offline = () => { setConnection('offline'); socket?.close() }
    window.addEventListener('online', online)
    window.addEventListener('offline', offline)
    void connect()
    return () => {
      closed = true
      clearTimeout(timer)
      clearTimeout(flushTimer)
      window.removeEventListener('online', online)
      window.removeEventListener('offline', offline)
      socket?.close()
    }
  }, [matchId, attempt])

  const subscribe = useCallback((fn: (m: ServerMessage) => void) => {
    listeners.current.add(fn)
    return () => { listeners.current.delete(fn) }
  }, [])
  return { state, connection, error, subscribe, retry: () => setAttempt((n) => n + 1) }
}

export type Subscribe = ReturnType<typeof useMatch>['subscribe']

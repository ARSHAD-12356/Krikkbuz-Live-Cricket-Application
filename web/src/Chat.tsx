import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import type { ChatMessage } from '../../shared/types.ts'
import { api, type Session } from './api.ts'
import { Button, Empty, Loading, Problem } from './ui.tsx'
import type { Connection, Subscribe } from './useMatch.ts'

interface Props { matchId: string; session: Session | null; subscribe: Subscribe; connection: Connection; onSignIn: () => void }

const merge = (a: ChatMessage[], b: ChatMessage[]) => {
  const byId = new Map([...a, ...b].map((m) => [m.id, m]))
  return [...byId.values()].sort((x, y) => x.createdAt.localeCompare(y.createdAt)).slice(-200)
}

export function Chat({ matchId, session, subscribe, connection, onSignIn }: Props) {
  const [messages, setMessages] = useState<ChatMessage[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const pinned = useRef(true)

  const load = useCallback(() => {
    setLoadError(null)
    api<{ messages: ChatMessage[] }>(`/matches/${matchId}/chat`).then((r) => setMessages((m) => merge(m ?? [], r.messages)), (e) => setLoadError(e.message))
  }, [matchId])
  // Chat is not replayed by the socket, so read it again after every reconnect.
  useEffect(() => { if (connection === 'live' || connection === 'connecting') load() }, [load, connection])
  useEffect(() => subscribe((m) => { if (m.type === 'chat') setMessages((all) => merge(all ?? [], [m.message])) }), [subscribe])
  useEffect(() => { if (pinned.current && list.current) list.current.scrollTop = list.current.scrollHeight }, [messages])

  const send = async (e: FormEvent) => {
    e.preventDefault()
    if (!session || !text.trim() || sending) return
    setSending(true)
    setError(null)
    try {
      const { message } = await api<{ message: ChatMessage }>(`/matches/${matchId}/chat`, { token: session.token, body: { text } })
      pinned.current = true
      setMessages((all) => merge(all ?? [], [message]))
      setText('')
    } catch (err) {
      setError((err as Error).message)
    }
    setSending(false)
  }

  return (
    <div className="flex h-full min-h-80 flex-col">
      <h2 className="font-board text-3xl font-bold">Fan chat</h2>
      {loadError && !messages ? <Problem onRetry={load}>{loadError}</Problem> : !messages ? <Loading label="Loading messages…" /> : (
        <ol ref={list} role="log" aria-label="Chat messages" tabIndex={0} className="mt-2 max-h-[55vh] min-h-40 flex-1 overflow-y-auto"
          onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40 }}>
          {messages.length === 0 && <li><Empty>No messages yet. Start the conversation.</Empty></li>}
          {messages.map((m) => (
            <li key={m.id} className="border-b border-rule py-2">
              <span className={`font-semibold ${m.userId === session?.user.id ? 'text-cherry' : ''}`}>{m.name}</span>{' '}
              <time dateTime={m.createdAt} className="text-sm text-ink-soft">{new Date(m.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time>
              <p className="break-words">{m.text}</p>
            </li>
          ))}
        </ol>
      )}
      {error && <div className="mt-3"><Problem>{error}</Problem></div>}
      {session ? (
        <form onSubmit={send} className="mt-3 flex gap-2">
          <label htmlFor="chat-text" className="sr-only">Message</label>
          <input id="chat-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" placeholder="Message other fans"
            className="min-h-11 min-w-0 flex-1 rounded-md border border-ink-soft/60 bg-white px-3" />
          <Button type="submit" disabled={!text.trim() || sending}>Send</Button>
        </form>
      ) : <Button className="mt-3" onClick={onSignIn}>Sign in to chat</Button>}
    </div>
  )
}

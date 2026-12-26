import { useState } from 'react'
import { api } from './api.ts'
import { Button } from './ui.tsx'

const EXAMPLES = ['Who is the top scorer?', 'Who has the most wickets?', 'What do they need to win?', 'How many runs came in the last over?']
interface Entry { id: number; question: string; answer?: string; error?: string }
const Recognition = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition

export function Ask({ matchId }: { matchId: string }) {
  const [entries, setEntries] = useState<Entry[]>([])
  const [text, setText] = useState('')
  const [listening, setListening] = useState(false)
  const [voiceError, setVoiceError] = useState<string | null>(null)
  const busy = entries.some((e) => !e.answer && !e.error)

  const ask = async (question: string) => {
    question = question.trim()
    if (!question || busy) return
    const id = Date.now()
    setText('')
    setEntries((all) => [{ id, question }, ...all])
    const result: Partial<Entry> = await api<{ answer: string }>(`/matches/${matchId}/ask`, { body: { question } }).catch((e) => ({ error: e.message }))
    setEntries((all) => all.map((e) => (e.id === id ? { ...e, ...result } : e)))
  }
  const listen = () => {
    const r = new Recognition()
    r.lang = navigator.language || 'en-IN'
    r.onresult = (e: any) => void ask(e.results[0][0].transcript)
    r.onerror = () => setVoiceError('No question was heard. Check microphone access, or type it instead.')
    r.onend = () => setListening(false)
    setVoiceError(null)
    setListening(true)
    r.start()
  }

  return (
    <div>
      <h2 className="font-board text-3xl font-bold">Ask the match</h2>
      <p className="text-ink-soft">Answers come only from this match's recorded balls.</p>
      <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); void ask(text) }}>
        <label htmlFor="ask-text" className="sr-only">Question</label>
        <input id="ask-text" value={text} onChange={(e) => setText(e.target.value)} maxLength={300} autoComplete="off" placeholder="Who is the top scorer?"
          className="min-h-11 min-w-0 flex-1 rounded-md border border-ink-soft/60 bg-white px-3" />
        <Button type="submit" disabled={!text.trim() || busy}>Ask</Button>
      </form>
      {Recognition && <Button kind="quiet" className="mt-2" disabled={listening || busy} onClick={listen}>{listening ? 'Listening…' : 'Ask by voice'}</Button>}
      {voiceError && <p role="alert" className="mt-2 text-cherry">{voiceError}</p>}
      <div role="log" aria-label="Answers" className="mt-4">
        {entries.map((e) => (
          <article key={e.id} className="border-b border-rule py-3">
            <h3 className="text-ink-soft">{e.question}</h3>
            <p className={`mt-1 text-lg ${e.error ? 'text-cherry' : 'font-semibold'}`}>{e.answer ?? e.error ?? 'Checking the scorecard…'}</p>
          </article>
        ))}
      </div>
      {entries.length === 0 && (
        <ul className="space-y-2">{EXAMPLES.map((q) => (
          <li key={q}><button type="button" onClick={() => ask(q)} className="min-h-11 w-full rounded-md bg-plate px-3 text-left hover:bg-white">{q}</button></li>
        ))}</ul>
      )}
    </div>
  )
}

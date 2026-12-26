import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api, type Session } from './api.ts'
import { Button, Problem } from './ui.tsx'

const field = 'mt-1 block min-h-11 w-full rounded-md border border-ink-soft/60 bg-white px-3'

export function AuthDialog({ onClose, onDone }: { onClose: () => void; onDone: (s: Session) => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { ref.current?.showModal() }, [])

  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    const body = Object.fromEntries(new FormData(e.currentTarget))
    setBusy(true)
    setError(null)
    try { onDone(await api<Session>(`/auth/${mode}`, { body })) }
    catch (err) { setError((err as Error).message); setBusy(false) }
  }
  const title = mode === 'login' ? 'Sign in' : 'Create account'
  return (
    <dialog ref={ref} onClose={onClose} aria-labelledby="auth-title" className="m-auto w-[min(26rem,calc(100vw-2rem))] rounded-lg bg-sight p-6 text-ink backdrop:bg-board-deep/70">
      <h2 id="auth-title" className="font-board text-3xl font-bold">{title}</h2>
      <form onSubmit={submit} className="mt-4 space-y-4">
        {mode === 'signup' && <label className="block">Name shown to other fans<input name="name" required maxLength={40} autoComplete="nickname" className={field} /></label>}
        <label className="block">Email<input name="email" type="email" required autoComplete="email" className={field} /></label>
        <label className="block">Password<input name="password" type="password" required minLength={mode === 'signup' ? 6 : 1} autoComplete={mode === 'login' ? 'current-password' : 'new-password'} className={field} /></label>
        {error && <Problem>{error}</Problem>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy} className="flex-1">{title}</Button>
          <Button kind="quiet" onClick={() => ref.current?.close()}>Cancel</Button>
        </div>
      </form>
      <button type="button" className="mt-4 min-h-11 underline" onClick={() => { setError(null); setMode(mode === 'login' ? 'signup' : 'login') }}>
        {mode === 'login' ? 'New here? Create account' : 'Already have an account? Sign in'}
      </button>
    </dialog>
  )
}

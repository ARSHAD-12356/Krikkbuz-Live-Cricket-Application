import type { User } from '../../shared/types.ts'

/** Where the server runs. Empty means the same address as this page; set VITE_API_URL when the UI is hosted apart. */
export const SERVER_URL = (import.meta.env.VITE_API_URL ?? '').trim().replace(/\/+$/, '')

export class ApiError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

const SESSION = 'kb:session'
export interface Session { token: string; user: User }

export function readSession(): Session | null {
  try { return JSON.parse(localStorage.getItem(SESSION) ?? 'null') } catch { return null }
}
export function writeSession(s: Session | null) {
  try {
    if (s) localStorage.setItem(SESSION, JSON.stringify(s))
    else localStorage.removeItem(SESSION)
  } catch { /* storage blocked: the session lasts until the tab closes */ }
}

export async function api<T>(path: string, options: { token?: string; body?: unknown } = {}): Promise<T> {
  let res: Response
  try {
    res = await fetch(`${SERVER_URL}/api${path}`, {
      method: options.body === undefined ? 'GET' : 'POST',
      headers: {
        ...(options.body !== undefined && { 'Content-Type': 'application/json' }),
        ...(options.token && { Authorization: `Bearer ${options.token}` }),
      },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError(0, "Can't reach the server. Check your connection and try again.")
  }
  const data = await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(res.status, data?.error ?? 'The server could not complete that. Try again.')
  return data as T
}

import type { Config } from '../config.ts'

export interface Llm {
  /** Returns parsed JSON, or null on any failure. Callers always have a rule-based fallback. */
  json(system: string, user: string, timeoutMs: number): Promise<any | null>
}

const PROVIDERS: Record<string, { url: string; model: string; extra?: object }> = {
  groq: { url: 'https://api.groq.com/openai/v1', model: 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' } },
  gemini: { url: 'https://generativelanguage.googleapis.com/v1beta/openai', model: 'gemini-3.5-flash-lite' },
  openrouter: { url: 'https://openrouter.ai/api/v1', model: '' },
}
const COOLDOWN_MS = 30_000

export function createLlm(config: Config['llm'], fetchFn: typeof fetch = fetch): Llm | null {
  if (!config) return null
  const provider = PROVIDERS[config.provider]
  if (!provider) throw new Error(`LLM_PROVIDER must be one of: ${Object.keys(PROVIDERS).join(', ')}`)
  const model = config.model || provider.model
  if (!model) throw new Error(`LLM_MODEL is required for ${config.provider}`)
  let pausedUntil = 0

  return {
    async json(system, user, timeoutMs) {
      if (Date.now() < pausedUntil) return null
      try {
        const res = await fetchFn(`${provider.url}/chat/completions`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.apiKey}` },
          body: JSON.stringify({
            model, temperature: 0.4, max_tokens: 800, response_format: { type: 'json_object' }, ...provider.extra,
            messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        })
        if (!res.ok) {
          // Rate limited or misconfigured: stop asking for a while instead of failing on every ball.
          if (res.status === 429 || res.status === 401 || res.status === 403 || res.status === 404) pausedUntil = Date.now() + COOLDOWN_MS
          console.warn(`LLM request failed with status ${res.status}`)
          return null
        }
        const body: any = await res.json()
        const text: string = body.choices?.[0]?.message?.content ?? ''
        return JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
      } catch (err) {
        console.warn('LLM request failed:', (err as Error).name)
        return null
      }
    },
  }
}

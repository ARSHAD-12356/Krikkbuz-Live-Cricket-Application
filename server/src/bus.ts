import { randomUUID } from 'node:crypto'
import { Redis } from 'ioredis'
import type { ServerMessage } from '../../shared/types.ts'

export interface Envelope { matchId: string; message: ServerMessage }
type Handler = (e: Envelope) => void

export interface Bus {
  publish(e: Envelope): void
  subscribe(handler: Handler): void
  /** Counts an action in a sliding window. False means over the limit. */
  allow(key: string, limit: number, windowMs: number): Promise<boolean>
  close(): Promise<void>
}

/** Single instance: everything stays in this process. */
export class LocalBus implements Bus {
  protected handlers: Handler[] = []
  private hits = new Map<string, number[]>()
  private sweep = setInterval(() => {
    const cutoff = Date.now() - 15 * 60_000
    for (const [key, times] of this.hits) if ((times.at(-1) ?? 0) < cutoff) this.hits.delete(key)
  }, 60_000).unref()

  publish(e: Envelope) { for (const h of this.handlers) h(e) }
  subscribe(handler: Handler) { this.handlers.push(handler) }
  async allow(key: string, limit: number, windowMs: number) {
    const now = Date.now()
    const recent = (this.hits.get(key) ?? []).filter((t) => t > now - windowMs)
    const ok = recent.length < limit
    if (ok) recent.push(now)
    this.hits.set(key, recent)
    return ok
  }
  async close() { clearInterval(this.sweep) }
}

const CHANNEL = 'krikbuzz:events'
const ALLOW_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[2])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[3]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[2])
return 1`

/**
 * Several instances: local clients are served directly, other instances through Redis.
 * If Redis drops a message, the hub sees the gap in `seq` and re-reads the balls from Postgres.
 */
export class RedisBus extends LocalBus {
  private readonly origin = randomUUID()
  private readonly pub: Redis
  private readonly sub: Redis

  constructor(connect: () => Redis) {
    super()
    this.pub = connect()
    this.sub = connect()
    for (const c of [this.pub, this.sub]) c.on('error', (err) => console.error('Redis:', err.message))
    this.sub.on('message', (_channel, raw) => {
      const { origin, ...envelope } = JSON.parse(raw)
      if (origin !== this.origin) super.publish(envelope)
    })
    this.sub.subscribe(CHANNEL).catch((err) => console.error('Redis subscribe failed:', err.message))
  }
  override publish(e: Envelope) {
    super.publish(e)
    this.pub.publish(CHANNEL, JSON.stringify({ origin: this.origin, ...e })).catch((err) => console.error('Redis publish failed:', err.message))
  }
  override async allow(key: string, limit: number, windowMs: number) {
    try {
      return (await this.pub.eval(ALLOW_LUA, 1, `krikbuzz:rate:${key}`, Date.now(), windowMs, limit, randomUUID())) === 1
    } catch {
      return super.allow(key, limit, windowMs) // Redis is down: still limit per instance
    }
  }
  override async close() {
    await super.close()
    this.pub.disconnect()
    this.sub.disconnect()
  }
}

export const openBus = (redisUrl: string | null): Bus =>
  redisUrl ? new RedisBus(() => new Redis(redisUrl, { maxRetriesPerRequest: 1 })) : new LocalBus()

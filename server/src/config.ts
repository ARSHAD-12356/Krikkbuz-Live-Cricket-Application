import { randomBytes } from 'node:crypto'

export interface Config {
  port: number
  production: boolean
  databaseUrl: string | null
  databaseSsl: boolean
  dataDir: string
  jwtSecret: string
  jwtExpiresIn: string
  admin: { email: string; password: string } | null
  fan: { email: string; password: string } | null
  llm: { provider: string; apiKey: string; model: string } | null
  redisUrl: string | null
  ballIntervalMs: number
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const production = env.NODE_ENV === 'production'
  let jwtSecret = env.JWT_SECRET ?? ''
  if (production && jwtSecret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters in production')
  if (production && !env.DATABASE_URL) throw new Error('DATABASE_URL must be set in production')
  if (!jwtSecret) {
    jwtSecret = randomBytes(48).toString('hex')
    console.warn('JWT_SECRET is not set: using a temporary one, so logins end when the server restarts')
  }
  const account = (email?: string, password?: string) => (email && password ? { email: email.toLowerCase(), password } : null)
  const interval = Number(env.BALL_INTERVAL_MS || 2500)
  if (!(interval >= 100 && interval <= 3000)) throw new Error('BALL_INTERVAL_MS must be between 100 and 3000')
  return {
    port: Number(env.PORT || 4000),
    production,
    databaseUrl: env.DATABASE_URL || null,
    databaseSsl: env.DATABASE_SSL === 'require',
    dataDir: env.PGLITE_DIR || './data/pg',
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
    admin: account(env.ADMIN_EMAIL, env.ADMIN_PASSWORD),
    fan: account(env.FAN_EMAIL, env.FAN_PASSWORD),
    llm: env.LLM_PROVIDER && env.LLM_API_KEY ? { provider: env.LLM_PROVIDER, apiKey: env.LLM_API_KEY, model: env.LLM_MODEL || '' } : null,
    redisUrl: env.REDIS_URL || null,
    ballIntervalMs: interval,
  }
}

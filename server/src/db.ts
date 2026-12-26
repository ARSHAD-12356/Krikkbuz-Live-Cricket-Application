import { mkdirSync, readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import pg from 'pg'
import type { Config } from './config.ts'

export interface Queryable {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>
  close(): Promise<void>
}

const schema = readFileSync(new URL('./schema.sql', import.meta.url), 'utf8')

/** Postgres when DATABASE_URL is set; otherwise embedded Postgres (PGlite) running the same SQL. */
export async function openDb(config: Pick<Config, 'databaseUrl' | 'databaseSsl' | 'dataDir'>): Promise<Db> {
  return config.databaseUrl ? openPostgres(config.databaseUrl, config.databaseSsl) : openEmbedded(config.dataDir)
}

async function openPostgres(connectionString: string, ssl: boolean): Promise<Db> {
  const pool = new pg.Pool({ connectionString, max: 10, ssl: ssl ? { rejectUnauthorized: true } : undefined })
  pool.on('error', (err) => console.error('Idle database connection failed:', err.message))
  const client = await pool.connect()
  try {
    // Two instances may boot together; the lock stops them racing on CREATE TABLE.
    await client.query('SELECT pg_advisory_lock(727001)')
    await client.query(schema)
  } finally {
    await client.query('SELECT pg_advisory_unlock(727001)').catch(() => {})
    client.release()
  }
  return {
    query: async (sql, params) => (await pool.query(sql, params as any[])).rows as any[],
    async tx(fn) {
      const c = await pool.connect()
      try {
        await c.query('BEGIN')
        const result = await fn({ query: async (sql, params) => (await c.query(sql, params as any[])).rows as any[] })
        await c.query('COMMIT')
        return result
      } catch (err) {
        await c.query('ROLLBACK').catch(() => {})
        throw err
      } finally {
        c.release()
      }
    },
    close: () => pool.end(),
  }
}

export async function openEmbedded(dataDir: string): Promise<Db> {
  const inMemory = dataDir.startsWith('memory://')
  if (!inMemory) mkdirSync(dataDir, { recursive: true })
  const lite = await PGlite.create(dataDir)
  await lite.exec(schema)
  return {
    query: async (sql, params) => (await lite.query(sql, params as any[])).rows as any[],
    tx: (fn) => lite.transaction((t) => fn({ query: async (sql, params) => (await t.query(sql, params as any[])).rows as any[] })) as any,
    close: () => lite.close(),
  }
}

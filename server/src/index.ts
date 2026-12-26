import { createLlm } from './ai/llm.ts'
import { createApp } from './app.ts'
import { openBus } from './bus.ts'
import { loadConfig } from './config.ts'
import { openDb } from './db.ts'

const config = loadConfig()
const db = await openDb(config)
const app = await createApp({ config, db, bus: openBus(config.redisUrl), llm: createLlm(config.llm) })

app.server.listen(config.port, () => {
  console.log(`Krikbuzz Live on http://localhost:${config.port}`)
  console.log(`Database: ${config.databaseUrl ? 'Postgres' : `embedded (${config.dataDir})`}, AI: ${config.llm?.provider ?? 'rules only'}, Redis: ${config.redisUrl ? 'on' : 'off'}`)
})
app.sim.start()
app.writer.backfill().catch((err) => console.error('Commentary backfill failed:', err))

let closing = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (closing) return
    closing = true
    await app.close()
    await db.close()
    process.exit(0)
  })
}

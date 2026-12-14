import { environment, requireDatabaseUrl } from '../../../packages/core/env.ts'
import { PgStore } from '../../../packages/db/pg.ts'
import { createWorker } from './worker.ts'

process.env.TAC_ANALYTICS_DISABLED = 'true'
process.env.TWILIO_LOG_LEVEL = 'silent'

const env = environment()
const store = new PgStore(requireDatabaseUrl(env), {
  schema: process.env.NIGHTJAR_PG_SCHEMA || undefined,
})
await store.migrate()

const worker = createWorker({ env, store })
const port = Number(process.env.WORKER_PORT || env.WORKER_PORT || 4188)
const server = worker.startHealthServer(env.HOST, port)
await worker.tick()
console.log('Nightjar worker running · health on', `${env.HOST}:${port}`, '· voice', env.VOICE_MODE)

async function shutdown() {
  await worker.stop()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  await store.close()
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())

import { environment, requireDatabaseUrl } from '../../../packages/core/env.ts'
import { PgStore } from '../../../packages/db/pg.ts'
import { createVoiceApp } from './app.ts'

process.env.TAC_ANALYTICS_DISABLED = 'true'
process.env.TWILIO_LOG_LEVEL = 'silent'

const env = environment()
const store = new PgStore(requireDatabaseUrl(env), {
  schema: process.env.NIGHTJAR_PG_SCHEMA || undefined,
})
await store.migrate()

const { app } = createVoiceApp({ env, store })
const port = Number(process.env.VOICE_PORT || env.VOICE_PORT || 4187)
const address = await app.listen({ host: env.HOST, port })
console.log('Nightjar voice gateway listening at', address, '· voice', env.VOICE_MODE)

async function shutdown() {
  await app.close()
  await store.close()
}

process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())

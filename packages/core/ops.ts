import { environment, requireDatabaseUrl } from './env.ts'
import { PgStore } from '../db/pg.ts'
import { callbacks } from './security.ts'

const env = environment()
const dbUrl = requireDatabaseUrl(env)
const s = new PgStore(dbUrl)
try {
  await s.migrate()
  const command = process.argv[2]
  if (command === 'pause' || command === 'resume')
    await s.setSetting('pause', command === 'pause' ? '1' : '0')
  else if (command === 'purge') await s.purge()
  else if (command === 'retry-stalled') console.log('Re-queued timers', await s.resumeTimers())
  else if (command !== 'status')
    throw Error('Use npm run ops -- pause, resume, status, purge or retry-stalled.')
  const count = await s.countOutboundCalls(s.clock() - 86_400_000)
  console.log(
    'Demo callbacks',
    (await callbacks(env, s)) ? 'enabled' : 'paused',
    '· outbound attempts in retained sessions (24h)',
    count,
    '· stalled timers',
    await s.stalled(),
  )
} finally {
  await s.close()
}

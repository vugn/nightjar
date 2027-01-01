import { statSync, existsSync } from 'node:fs'
import OpenAI from 'openai'
import twilio from 'twilio'
import { browserOn, environment, requireDatabaseUrl, voiceOrigin } from './env.ts'
import { PgStore } from '../db/pg.ts'
import { simulate } from '../simulator/run.ts'
import { signedHttp, signedUpgrade } from './probe.ts'

const errors: string[] = []
function check(name: string, valid: boolean) {
  console.log(valid ? 'PASS' : 'FAIL', name)
  if (!valid) errors.push(name)
}
async function probe(name: string, fn: () => Promise<boolean>) {
  try {
    check(name, await fn())
  } catch {
    check(name, false)
  }
}

async function main() {
  const e = environment()
  const [major, minor] = process.versions.node.split('.').map(Number)
  check('Node runtime', major! > 24 || (major === 24 && minor! >= 14))
  if (existsSync('.env') && process.platform !== 'win32')
    check('Private .env permissions', (statSync('.env').mode & 0o077) === 0)
  check('P1 dispatch and callback', (await simulate('leak')).ticket.callback === 'delivered')
  check('P0 holds technician dispatch', (await simulate('gas')).ticket.state === 'MANAGER_NOTIFIED')
  check('Routine deferral', (await simulate('routine')).ticket.attempts.length === 0)
  if (e.DATABASE_URL) {
    await probe('PostgreSQL connectivity', async () => {
      const store = new PgStore(requireDatabaseUrl(e))
      try {
        await store.migrate()
        return await store.ping()
      } finally {
        await store.close()
      }
    })
  }
  console.log(
    'Voice mode',
    e.VOICE_MODE,
    '· Browser',
    browserOn(e) ? 'configured' : 'off',
    '· Callbacks',
    e.DEMO_CALLBACKS_ENABLED,
  )
  if (e.VOICE_MODE === 'off') {
    console.log('Simulation only. Voice is disabled.')
    if (process.argv.includes('--online')) check('Voice enabled', false)
    return
  }
  if (!process.argv.includes('--online')) {
    console.log(
      'Offline validation only. Use npm run preflight -- --online for read-only connectivity checks.',
    )
    return
  }
  const api = twilio(e.TWILIO_ACCOUNT_SID, e.TWILIO_AUTH_TOKEN, { timeout: 8000 })
  const vOrigin = voiceOrigin(e)
  const url = vOrigin + '/voice/inbound'
  const network = { signal: AbortSignal.timeout(10000), redirect: 'error' as const }
  await Promise.all([
    probe('Public Web HTTPS serves the configured voice mode', async () => {
      const res = await fetch(e.PUBLIC_URL + '/health', network)
      const data = (await res.json()) as { ok: boolean; voice: string }
      return res.ok && data.ok && data.voice === e.VOICE_MODE
    }),
    ...(vOrigin !== e.PUBLIC_URL
      ? [
          probe('Public Voice Gateway HTTPS serves the configured voice mode', async () => {
            const res = await fetch(vOrigin + '/health', network)
            const data = (await res.json()) as { ok: boolean; voice: string }
            return res.ok && data.ok && data.voice === e.VOICE_MODE
          }),
        ]
      : []),
    probe('Unsigned webhooks return 403', async () => {
      const res = await fetch(url, {
        ...network,
        method: 'POST',
        body: new URLSearchParams({ test: 'unsigned' }),
      })
      return res.status === 403
    }),
    probe('Signed TwiML reaches the public handler', () => signedHttp(e)),
    ...(e.VOICE_MODE === 'ivr'
      ? []
      : [probe('Signed WSS upgrade and one-use stream guard', () => signedUpgrade(e))]),
    probe('Twilio number and webhook assignment', async () => {
      const number = (
        await api.incomingPhoneNumbers.list({ phoneNumber: e.TWILIO_PHONE_NUMBER, limit: 1 })
      )[0]
      if (!number || !number.capabilities.voice) return false
      const target = number.voiceApplicationSid
        ? await api.applications(number.voiceApplicationSid).fetch()
        : number
      check(
        'Phone POST status callback',
        target.statusCallback === vOrigin + '/voice/status' && target.statusCallbackMethod === 'POST',
      )
      return target.voiceUrl === url && target.voiceMethod === 'POST'
    }),
    ...(browserOn(e)
      ? [
          probe('Voice SDK TwiML app and API key', async () => {
            const client = twilio(e.TWILIO_API_KEY, e.TWILIO_API_SECRET, {
              accountSid: e.TWILIO_ACCOUNT_SID,
              timeout: 8000,
            })
            const application = await client.applications(e.TWILIO_TWIML_APP_SID).fetch()
            // Without it a browser call never ends server-side and the technician dial waits until the offer expires.
            check(
              'TwiML App POST status callback',
              application.statusCallback === vOrigin + '/voice/status' && application.statusCallbackMethod === 'POST',
            )
            return application.voiceUrl === url && application.voiceMethod === 'POST'
          }),
        ]
      : []),
    ...[
      ...new Set(
        e.VOICE_MODE === 'gpt-live'
          ? [e.LIVE_MODEL, e.TEXT_MODEL]
          : e.VOICE_MODE === 'relay'
            ? [e.TEXT_MODEL]
            : [],
      ),
    ].map((name) =>
      probe('OpenAI model visibility · ' + name, async () => {
        const ai = new OpenAI({ apiKey: e.OPENAI_API_KEY, maxRetries: 0, timeout: 8000 })
        return !!(await ai.models.retrieve(name)).id
      }),
    ),
  ])
  console.log('Model visibility does not prove real-time access. No calls placed or generation requested.')
}

try {
  await main()
} catch (error) {
  const text = (error as Error).message
  console.error(
    /^(Missing or invalid voice settings:|Check settings:|PUBLIC_URL must|VOICE_PUBLIC_URL must|DATABASE_URL must)/.test(
      text,
    )
      ? text
      : 'Preflight failed. Check settings.',
  )
  process.exitCode = 1
}
if (errors.length) process.exitCode = 1

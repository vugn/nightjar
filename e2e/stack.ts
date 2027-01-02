import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import twilio from 'twilio'
import { createVoiceApp } from '../apps/voice/src/app.ts'
import { createWorker } from '../apps/worker/src/worker.ts'
import { environment } from '../packages/core/env.ts'
import { PgStore } from '../packages/db/pg.ts'
import { localTLS } from './tls.ts'
import { fakeTwilio } from './twilio.ts'

const dbUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://nightjar:nightjar@127.0.0.1:5432/nightjar'

async function freePort() {
  return await new Promise<number>((done, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (!addr || typeof addr === 'string') return reject(Error('No free port'))
      srv.close((err) => (err ? reject(err) : done(addr.port)))
    })
  })
}

/**
 * The compiled site, the voice gateway and the worker on a private schema behind one HTTPS address.
 * The challenge service and Twilio are stand-ins, so nothing leaves this machine.
 */
export async function startStack(mode: 'ivr' | 'gpt-live', settings: Record<string, string> = {}) {
  const schema = 'e2e_' + randomBytes(6).toString('hex')
  const store = new PgStore(dbUrl, { schema })
  await store.migrate()
  const targets = { web: '', voice: '' }
  const proxy = await localTLS(targets)
  const vars = {
    VOICE_MODE: mode,
    DATABASE_URL: dbUrl,
    PUBLIC_URL: proxy.url,
    VOICE_PUBLIC_URL: proxy.url,
    TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
    TWILIO_AUTH_TOKEN: 'test'.repeat(8),
    TWILIO_PHONE_NUMBER: '+12025550100',
    TWILIO_API_KEY: 'SK' + 'b'.repeat(32),
    TWILIO_API_SECRET: 'test',
    TWILIO_TWIML_APP_SID: 'AP' + 'c'.repeat(32),
    TURNSTILE_SITE_KEY: 'local',
    TURNSTILE_SECRET_KEY: 'local',
    OPENAI_API_KEY: 'unused',
    DEMO_CALLBACKS_ENABLED: 'true',
    ...settings,
  }
  const env = environment(vars)
  const tw = await fakeTwilio({
    url: proxy.url,
    account: env.TWILIO_ACCOUNT_SID,
    token: env.TWILIO_AUTH_TOKEN,
    phone: env.TWILIO_PHONE_NUMBER,
    async stream(path, callSid) {
      const signature = twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, proxy.url + path, {})
      const ws = await voice.app.injectWS(path, { headers: { 'x-twilio-signature': signature } })
      const over = once(ws, 'close')
      ws.send(
        JSON.stringify({
          event: 'start',
          start: {
            accountSid: env.TWILIO_ACCOUNT_SID,
            callSid,
            streamSid: 'MZ' + 'd'.repeat(32),
            tracks: ['inbound'],
            customParameters: {},
            mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
          },
        }),
      )
      await over
    },
  })
  const voice = createVoiceApp({ env, store, provider: tw.carrier })
  const worker = createWorker({ env, store, provider: tw.carrier, pollMs: 250 })
  await worker.tick()
  targets.voice = await voice.app.listen({ port: 0, host: '127.0.0.1' })

  const port = await freePort()
  const logs: string[] = []
  const mockTurnstile = '--import=' + pathToFileURL(resolve('e2e/mock-turnstile.mjs')).href
  const web = spawn('node', ['apps/web/.next/standalone/apps/web/server.js'], {
    env: {
      ...process.env,
      ...vars,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, mockTurnstile].filter(Boolean).join(' '),
      NIGHTJAR_PG_SCHEMA: schema,
      HOSTNAME: '127.0.0.1',
      PORT: String(port),
      REQUIRE_WORKER_HEARTBEAT: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  web.stdout?.on('data', (d) => logs.push(String(d)))
  web.stderr?.on('data', (d) => logs.push(String(d)))
  targets.web = 'http://127.0.0.1:' + port

  async function stop() {
    await tw.close()
    if (web.exitCode === null) web.kill('SIGTERM')
    await worker.stop()
    proxy.close()
    await voice.app.close()
    await store.dropSchema().catch(() => {})
    await store.close()
  }
  for (let i = 0; ; i++) {
    const ok = await fetch(targets.web + '/health').then(
      (res) => res.ok,
      () => false,
    )
    if (ok) break
    if (web.exitCode !== null || i > 60) {
      await stop()
      throw Error('The web server did not start: ' + logs.join(''))
    }
    await new Promise((r) => setTimeout(r, 250))
  }
  return { url: proxy.url, store, tw, stop }
}

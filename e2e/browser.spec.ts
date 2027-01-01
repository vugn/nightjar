import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { createServer } from 'node:net'
import { resolve } from 'node:path'
import { mock } from 'node:test'
import { pathToFileURL } from 'node:url'
import { expect } from '@playwright/test'
import twilio from 'twilio'
import { GPTLiveProvider } from 'twilio-agent-connect'
import type { WebSocket } from 'ws'
import { createVoiceApp } from '../apps/voice/src/app.ts'
import { createWorker } from '../apps/worker/src/worker.ts'
import { environment } from '../packages/core/env.ts'
import type { Carrier } from '../packages/core/outbound.ts'
import { PgStore } from '../packages/db/pg.ts'
import { localTLS } from './tls.ts'
import { test } from './quiet.ts'

const dbUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://nightjar:nightjar@127.0.0.1:5432/nightjar'

async function freePort() {
  return await new Promise<number>((resolvePort, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (!addr || typeof addr === 'string') return reject(Error('No free port'))
      srv.close((err) => (err ? reject(err) : resolvePort(addr.port)))
    })
  })
}

async function waitHealthy(url: string, proc: ReturnType<typeof spawn>, logs: string[]) {
  for (let i = 0; i < 60; i++) {
    if (proc.exitCode !== null) throw Error('Web server exited early: ' + logs.join(''))
    try {
      const res = await fetch(url + '/health')
      if (res.ok) return
    } catch {}
    await new Promise((r) => setTimeout(r, 250))
  }
  throw Error('Timed out waiting for web server: ' + logs.join(''))
}

// Only the browser SDK transport, challenge service, carrier and upstream model are doubles.
// Exercise the compiled Next.js app, real JWT issuance, TAC, signed TwiML, PG worker & cross-process SSE.
test.use({ ignoreHTTPSErrors: true })
test('browser resident → Agent Connect → private offer → confirmed ETA → callback with local providers', async ({
  page,
}, info) => {
  test.setTimeout(60_000)
  process.env.TAC_ANALYTICS_DISABLED = 'true'
  process.env.TWILIO_LOG_LEVEL = 'silent'
  const schema = 'e2e_browser_' + randomBytes(6).toString('hex')
  const store = new PgStore(dbUrl, { schema })
  await store.migrate()

  const targets = { web: '', voice: '' }
  const proxy = await localTLS(targets)

  const env = environment({
    VOICE_MODE: 'gpt-live',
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
  })

  const requests: Parameters<Carrier['create']>[0][] = []
  const sid = (i: number) => 'CA' + String(i).repeat(32)
  const provider: Carrier = {
    async create(options) {
      requests.push(options)
      return { sid: sid(requests.length + 1) }
    },
    async inspect() {
      throw Error('No external calls')
    },
    async stop() {},
  }

  const voice = createVoiceApp({ env, store, provider })
  const worker = createWorker({ env, store, provider, pollMs: 250 })
  await worker.tick()
  targets.voice = await voice.app.listen({ host: '127.0.0.1', port: 0 })

  const mockImportUrl = pathToFileURL(resolve('e2e/mock-turnstile.mjs')).href
  const baseNodeOpts = process.env.NODE_OPTIONS ? process.env.NODE_OPTIONS + ' ' : ''
  const webPort = await freePort()
  const webLogs: string[] = []
  const webProc = spawn('node', ['apps/web/.next/standalone/apps/web/server.js'], {
    env: {
      ...process.env,
      NODE_OPTIONS: `${baseNodeOpts}--import=${mockImportUrl}`,
      DATABASE_URL: dbUrl,
      NIGHTJAR_PG_SCHEMA: schema,
      VOICE_MODE: 'gpt-live',
      HOSTNAME: '127.0.0.1',
      PORT: String(webPort),
      PUBLIC_URL: proxy.url,
      VOICE_PUBLIC_URL: proxy.url,
      TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID,
      TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
      TWILIO_PHONE_NUMBER: env.TWILIO_PHONE_NUMBER,
      TWILIO_API_KEY: env.TWILIO_API_KEY,
      TWILIO_API_SECRET: env.TWILIO_API_SECRET,
      TWILIO_TWIML_APP_SID: env.TWILIO_TWIML_APP_SID,
      TURNSTILE_SITE_KEY: env.TURNSTILE_SITE_KEY,
      TURNSTILE_SECRET_KEY: env.TURNSTILE_SECRET_KEY,
      OPEN_AI_UNUSED: '1',
      JUDGE_ACCESS_CODE: 'TEST-JUDGE-42',
      OPENAI_API_KEY: 'unused',
      DEMO_CALLBACKS_ENABLED: 'true',
      REQUIRE_WORKER_HEARTBEAT: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  webProc.stdout?.on('data', (d) => webLogs.push(String(d)))
  webProc.stderr?.on('data', (d) => webLogs.push(String(d)))
  targets.web = 'http://127.0.0.1:' + webPort
  await waitHealthy(targets.web, webProc, webLogs)

  try {
    const frames: string[] = []
    const model = new EventEmitter()
    const emit = (event: unknown) => model.emit('message', JSON.stringify(event))
    Object.assign(model, {
      readyState: 1,
      send: (data: string) => {
        const frame = JSON.parse(data)
        frames.push(frame.type)
        if (frame.type === 'session.close') emit({ type: 'session.closed' })
      },
      close: () => model.emit('close'),
    })
    mock.method(GPTLiveProvider.prototype, 'openModelSocket', async () => model as WebSocket)

    await page.addInitScript(() => {
      class Line extends EventTarget {
        on(name: string, fn: EventListenerOrEventListenerObject) {
          this.addEventListener(name, fn)
        }
        status() {
          return 'open'
        }
        accept() {
          this.dispatchEvent(new Event('accept'))
        }
        reject() {
          this.dispatchEvent(new Event('reject'))
        }
        disconnect() {
          this.dispatchEvent(new Event('disconnect'))
        }
        mute(flag: boolean) {
          document.body.dataset.muted = String(flag)
        }
        sendDigits(digit: string) {
          document.body.dataset.digits = (document.body.dataset.digits || '') + digit
        }
      }
      class Device {
        listeners: Record<string, (c: Line) => void> = {}
        receive: () => void
        constructor(token: string) {
          if (!token.startsWith('eyJ')) throw Error('Missing voice JWT')
          this.receive = () => this.listeners.incoming?.(new Line())
        }
        on(event: string, fn: (c: Line) => void) {
          this.listeners[event] = fn
        }
        register() {
          window.addEventListener('test-ring', this.receive)
        }
        connect({ params }: { params: { DeskRole: string } }) {
          document.body.dataset.role = params.DeskRole
          return new Line()
        }
        destroy() {
          window.removeEventListener('test-ring', this.receive)
        }
      }
      ;(window as Window & { __nightjarVoiceSdk?: { Device: typeof Device } }).__nightjarVoiceSdk = { Device }
    })

    let blocked = true
    await page.route('**/*', async (route) => {
      const url = new URL(route.request().url())
      if (url.hostname === 'challenges.cloudflare.com' && blocked) {
        blocked = false
        return route.abort()
      }
      if (url.hostname === 'challenges.cloudflare.com')
        return route.fulfill({
          contentType: 'text/javascript',
          body: "window.turnstile={render(el,options){options.callback('local-proof');return 'local'},remove(){}}",
        })
      if (url.origin !== proxy.url) return route.abort()
      return route.continue()
    })

    const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
    await page.goto(proxy.url + '/desk?stage=live')
    await expect(page.getByLabel('Judge access code')).toBeVisible()
    await page.getByLabel('Judge access code').fill('WRONG-CODE')
    await press('Unlock Live Call')
    await expect(page.getByRole('alert').filter({ hasText: 'Invalid judge access code.' })).toBeVisible()
    await page.getByLabel('Judge access code').fill('TEST-JUDGE-42')
    await press('Unlock Live Call')
    await expect(page.getByRole('alert').filter({ hasText: 'Verification unavailable' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Call from this browser' })).toBeDisabled()
    await page.screenshot({ path: info.outputPath('voice-verification.png') })
    await press('Retry verification')
    await expect(page.getByRole('button', { name: 'Call from this browser' })).toBeEnabled()
    await page.getByRole('checkbox', { name: /Be the technician/ }).check()
    await press('Call from this browser')
    await expect(page.locator('body')).toHaveAttribute('data-role', 'report')

    const from = (
      await store.pool.query<{ target: string; as_tech: boolean }>(
        'SELECT target, as_tech FROM sandboxes WHERE target IS NOT NULL',
      )
    ).rows[0]!
    expect(from.as_tech).toBe(true)
    expect(from.target).toMatch(/^client:nj_/)

    const post = async (path: string, id = 1, fields: Record<string, string> = {}) => {
      const form = { AccountSid: env.TWILIO_ACCOUNT_SID, CallSid: sid(id), From: from.target, ...fields }
      const url = new URL(path, proxy.url).href
      expect(new URL(url).origin).toBe(proxy.url)
      const response = await page.request.post(url, {
        form,
        headers: {
          'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, url, form),
        },
      })
      expect(response.status()).toBe(200)
      return response.text()
    }

    const input = await post('/voice/inbound', 1, { DeskRole: 'report' })
    const path = input.match(/(\/voice\/socket\/\w+)/)![1]!
    const ws = await voice.app.injectWS(path, {
      headers: {
        'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, proxy.url + path, {}),
      },
    })
    const closed = once(ws, 'close')
    ws.send(
      JSON.stringify({
        event: 'start',
        start: {
          accountSid: env.TWILIO_ACCOUNT_SID,
          callSid: sid(1),
          streamSid: 'MZ' + 'd'.repeat(32),
          tracks: ['inbound'],
          customParameters: {},
          mediaFormat: { encoding: 'audio/x-mulaw', sampleRate: 8000, channels: 1 },
        },
      }),
    )
    await expect.poll(() => frames[0]).toBe('session.start')
    emit({ type: 'session.started' })
    emit({ type: 'session.output_audio.delta', delta: '////' })
    const report = (utterance: string, call_id: string) =>
      emit({
        type: 'response.event',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'function_call',
            name: 'report_turn',
            status: 'completed',
            call_id,
            arguments: JSON.stringify({ utterance, facts: {} }),
          },
        },
      })
    report('Water is dripping through the ceiling by an outlet in 3B.', 'first')
    await expect(page.getByText('Check the address').first()).toBeVisible()
    await expect(page.locator('.transcript').first()).toContainText(
      'Water is dripping through the ceiling by an outlet in 3B.',
    )
    await expect(page.locator('.intake-prompt')).toContainText('214 Pine Street')
    report('Yes', 'second')
    await expect(page.getByText('Ask caller name').first()).toBeVisible()
    report('Maya Lin', 'third')
    await closed
    expect(await post('/voice/finish/gpt-live')).toContain('consent/0')
    await expect(page.getByText('Keypad confirmation').first()).toBeVisible()
    await press('Mute')
    await expect(page.locator('body')).toHaveAttribute('data-muted', 'true')
    await press('Unmute')
    const digits = async (value: string) => {
      for (const digit of value) await press('Keypad ' + digit)
      const entry = await page.locator('body').evaluate((el) => {
        const d = el.dataset.digits
        delete el.dataset.digits
        return d
      })
      expect(entry).toBe(value)
      return { Digits: entry!.replace('#', '') }
    }
    await expect(page.getByRole('button', { name: 'Keypad 1', exact: true })).toBeVisible()
    await expect(page.locator('.intake-prompt')).toBeInViewport({ ratio: 0.95 })
    await page.screenshot({ path: info.outputPath('voice-consent.png'), fullPage: true })
    expect(await post('/voice/ivr/consent/0', 1, await digits('1'))).toContain('1042')
    await page.getByRole('button', { name: /Hang up on/ }).click()
    await post('/voice/status', 1, { CallStatus: 'completed' })
    const answer = async (n: number) => {
      await expect.poll(() => requests.length, { timeout: 14000 }).toBe(n)
      const opts = requests[n - 1]!
      expect(opts.to).toBe(from.target)
      expect(opts.machineDetection).toBeUndefined()
      await page.evaluate(() => window.dispatchEvent(new Event('test-ring')))
      const phoneLabel = n === 1 ? 'TECHNICIAN PHONE' : 'RESIDENT PHONE'
      const ansBtn = page.getByRole('button', { name: new RegExp('Answer call on ' + phoneLabel) })
      await expect(ansBtn).toBeVisible()
      await expect(page.getByText(n === 1 ? 'Job offer for Jordan' : 'Resident update').first()).toBeVisible()
      await expect(page.locator('.direct')).toHaveCount(0)
      await page.screenshot({ path: info.outputPath('voice-ring-' + n + '.png'), fullPage: true })
      await ansBtn.click()
      const base = opts.url!.slice(0, -6)
      const hangup = async () => {
        await page.getByRole('button', { name: new RegExp('Hang up on ' + phoneLabel) }).click()
        await post(opts.statusCallback!, n + 1, { CallStatus: 'completed', SequenceNumber: '3' })
      }
      return {
        body: await post(opts.url!, n + 1),
        enter: async (path: string, value: string) => post(base + path, n + 1, await digits(value)),
        hangup,
      }
    }
    const tech = await answer(1)
    await expect(page.getByText(/RESIDENT PHONE|TECHNICIAN PHONE · JORDAN LEE/)).toBeVisible()
    await expect(page.locator('.transcript').last()).toContainText(
      'Water is dripping through the ceiling by an outlet in 3B.',
    )
    expect(tech.body).toContain('3B')
    expect(await tech.enter('decision', '1')).toContain('How many minutes')
    expect(await tech.enter('eta', '27#')).toContain('27 minutes')
    expect(await tech.enter('confirm', '1')).toContain('arrival time is confirmed')
    await tech.hangup()
    const resident = await answer(2)
    expect(resident.body).toContain('Jordan accepted')
    expect(resident.body).toContain('27 minutes')
    await resident.hangup()
    await expect(page.getByRole('link', { name: /View full dispatch record/i })).toBeVisible({ timeout: 10_000 })
    await expect(page.getByText('RESIDENT PHONE · MAYA LIN · UNIT 3B')).toBeVisible()
    await expect(page.locator('.transcript').last()).toContainText(
      'Water is dripping through the ceiling by an outlet in 3B.',
    )
    await expect(page.locator('.transcript').last()).toContainText('27 minutes')
    await expect(page.locator('.transcript').last()).toContainText('Jordan accepted')
    await press('Disconnect')
    await expect(page.getByRole('button', { name: 'Disconnect', exact: true })).toHaveCount(0)
    await page.getByRole('link', { name: /View full dispatch record/i }).click()
    await expect(page.locator('.timeline')).toContainText('Resident callback completed')
    await expect(page.locator('.staff.accepted')).toContainText('27 min')
    expect(await store.tickets((await voice.calls.get(sid(1)))!.scope)).toHaveLength(1)
    expect(requests).toHaveLength(2)
  } finally {
    mock.restoreAll()
    await page.close()
    if (webProc.exitCode === null) webProc.kill('SIGTERM')
    await worker.stop()
    proxy.close()
    await voice.app.close()
    await store.dropSchema().catch(() => {})
    await store.close()
  }
})

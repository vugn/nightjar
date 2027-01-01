import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { createServer } from 'node:net'
import { expect } from '@playwright/test'
import twilio from 'twilio'
import { createVoiceApp } from '../apps/voice/src/app.ts'
import { createWorker } from '../apps/worker/src/worker.ts'
import { environment } from '../packages/core/env.ts'
import { PgStore } from '../packages/db/pg.ts'
import { localTLS } from './tls.ts'
import { test } from './quiet.ts'

const dbUrl =
  process.env.TEST_DATABASE_URL ||
  process.env.DATABASE_URL ||
  'postgresql://nightjar:nightjar@127.0.0.1:5432/nightjar'

async function freePort() {
  return await new Promise<number>((resolve, reject) => {
    const srv = createServer()
    srv.unref()
    srv.on('error', reject)
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address()
      if (!addr || typeof addr === 'string') return reject(Error('No free port'))
      srv.close((err) => (err ? reject(err) : resolve(addr.port)))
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

// Exercise secure cookies, the proxy, form signatures, real TwiML and cross-process PG SSE.
test.use({ ignoreHTTPSErrors: true })
test('a signed keypad call follows its private browser across HTTPS', async ({ page, browser }, info) => {
  test.setTimeout(60_000)
  const schema = 'e2e_phone_' + randomBytes(6).toString('hex')
  const store = new PgStore(dbUrl, { schema })
  await store.migrate()

  const targets = { web: '', voice: '' }
  const proxy = await localTLS(targets)

  const env = environment({
    VOICE_MODE: 'ivr',
    DATABASE_URL: dbUrl,
    PUBLIC_URL: proxy.url,
    VOICE_PUBLIC_URL: proxy.url,
    TWILIO_ACCOUNT_SID: 'AC' + 'a'.repeat(32),
    TWILIO_AUTH_TOKEN: 'test'.repeat(8),
    TWILIO_PHONE_NUMBER: '+12025550100',
  })
  const provider = {
    create: async () => {
      throw Error('Unexpected outbound call')
    },
    inspect: async () => {
      throw Error('External request disabled')
    },
    stop: async () => {},
  }
  const voice = createVoiceApp({ env, store, provider })
  const worker = createWorker({ env, store, provider, pollMs: 250 })
  await worker.tick()
  targets.voice = await voice.app.listen({ port: 0, host: '127.0.0.1' })

  const webPort = await freePort()
  const webLogs: string[] = []
  const webProc = spawn('node', ['apps/web/.next/standalone/apps/web/server.js'], {
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
      NIGHTJAR_PG_SCHEMA: schema,
      VOICE_MODE: 'ivr',
      HOSTNAME: '127.0.0.1',
      PORT: String(webPort),
      PUBLIC_URL: proxy.url,
      VOICE_PUBLIC_URL: proxy.url,
      TWILIO_ACCOUNT_SID: env.TWILIO_ACCOUNT_SID,
      TWILIO_AUTH_TOKEN: env.TWILIO_AUTH_TOKEN,
      TWILIO_PHONE_NUMBER: env.TWILIO_PHONE_NUMBER,
      REQUIRE_WORKER_HEARTBEAT: 'true',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  webProc.stdout?.on('data', (d) => webLogs.push(String(d)))
  webProc.stderr?.on('data', (d) => webLogs.push(String(d)))
  targets.web = 'http://127.0.0.1:' + webPort
  await waitHealthy(targets.web, webProc, webLogs)

  const stranger = await browser.newContext({ ignoreHTTPSErrors: true })
  try {
    const call = async (path: string, Digits = '', id = '1') => {
      const form = {
        From: '+12025550199',
        FromCountry: 'US',
        To: env.TWILIO_PHONE_NUMBER,
        AccountSid: env.TWILIO_ACCOUNT_SID,
        CallSid: 'CA' + id.repeat(32),
        Digits,
        ...(path === '/voice/status' ? { CallStatus: 'completed' } : {}),
      }
      const url = env.PUBLIC_URL + path
      const res = await page.request.post(url, {
        form,
        headers: {
          'x-twilio-signature': twilio.getExpectedTwilioSignature(env.TWILIO_AUTH_TOKEN, url, form),
        },
      })
      expect(res.status()).toBe(200)
      return res.text()
    }
    await page.goto(env.PUBLIC_URL + '/desk?stage=live')
    const button = (name: RegExp) => page.getByRole('button', { name })
    await expect(page.getByRole('link', { name: env.TWILIO_PHONE_NUMBER })).toBeVisible()
    const pin = async () => {
      if (!(await button(/Follow a phone call/).isVisible())) await page.getByText(/More: follow a phone call/).click()
      await button(/Follow a phone call/).click()
      const code = await page.locator('.phonecode strong').innerText()
      expect(code).toMatch(/^\d{4} \d{4}$/)
      return code.replace(' ', '')
    }
    const code = await pin()
    await page.screenshot({ path: info.outputPath('phone-link.png') })
    expect(await call('/voice/inbound')).toContain('eight digit')
    expect(await call('/voice/pair', code)).toContain('active leak')
    await expect(page.getByText(/Phone linked/i)).toBeVisible()
    await page.screenshot({ path: info.outputPath('phone-intake.png'), fullPage: true })
    await call('/voice/ivr/issue/0', '1')
    await call('/voice/ivr/electric/0', '1')
    expect(await call('/voice/ivr/unit/0', '1')).toContain('1042')
    await call('/voice/status')
    await expect(page.getByRole('link', { name: /Ticket #1042 · P1 · En route/i })).toBeVisible({ timeout: 15_000 })
    await page.screenshot({ path: info.outputPath('phone-job.png'), fullPage: true })
    const outsider = await stranger.newPage()
    await outsider.goto(env.PUBLIC_URL + '/tickets')
    await expect(outsider.getByText('No tickets yet')).toBeVisible()
    if (!(await page.getByLabel('Call as').isVisible())) await page.getByText(/More: follow a phone call/).click()
    await page.getByLabel('Call as').selectOption('manager')
    const second = await pin()
    await call('/voice/inbound', '', '2')
    const result = await call('/voice/pair', second, '2')
    expect(result).toContain('Morning brief')
    expect(result).toContain('Water leak')
    expect(result).not.toContain('Ceiling leak')
    await call('/voice/status', '', '2')
    await page.getByRole('link', { name: 'Records' }).first().click()
    await expect(page.locator('.table button')).toHaveCount(1)
    await expect(page.locator('.timeline')).toContainText('Jordan Lee · accepted · 35 min')
    expect((await store.pool.query("SELECT sid FROM calls WHERE leg!='inbound'")).rows).toHaveLength(0)
  } finally {
    await stranger.close()
    await page.close()
    if (webProc.exitCode === null) webProc.kill('SIGTERM')
    await worker.stop()
    proxy.close()
    await voice.app.close()
    await store.dropSchema().catch(() => {})
    await store.close()
  }
})

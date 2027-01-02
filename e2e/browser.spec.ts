import { EventEmitter } from 'node:events'
import { mock } from 'node:test'
import { expect } from '@playwright/test'
import { GPTLiveProvider } from 'twilio-agent-connect'
import type { WebSocket } from 'ws'
import { test } from './quiet.ts'
import { startStack } from './stack.ts'

test.use({ ignoreHTTPSErrors: true })

test('one browser plays the resident and Jordan: spoken report, keypad consent, offer, arrival time, callback', async ({
  page,
  context,
}, info) => {
  test.setTimeout(90_000)
  process.env.TAC_ANALYTICS_DISABLED = 'true'
  process.env.TWILIO_LOG_LEVEL = 'silent'
  const { url, store, tw, stop } = await startStack('gpt-live')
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
    const hear = (utterance: string) =>
      emit({
        type: 'response.event',
        event: {
          type: 'response.output_item.done',
          item: {
            type: 'function_call',
            name: 'report_turn',
            status: 'completed',
            call_id: utterance,
            arguments: JSON.stringify({ utterance, facts: {} }),
          },
        },
      })

    await tw.install(context)
    let blocked = true
    await page.route('**/*', async (route) => {
      const { hostname, origin } = new URL(route.request().url())
      if (hostname === 'challenges.cloudflare.com' && !blocked)
        return route.fulfill({
          contentType: 'text/javascript',
          body: "window.turnstile={render(el,options){options.callback('local-proof');return 'local'},remove(){}}",
        })
      if (origin === url) return route.continue()
      blocked = false
      return route.abort()
    })

    const press = (name: string | RegExp) => page.getByRole('button', { name, exact: true }).click()
    const phone = (owner: string) => page.getByRole('region', { name: owner + '’s phone' })
    await page.goto(url + '/desk')
    await press('Call from this browser')
    await expect(page.getByRole('alert').filter({ hasText: 'Verification unavailable' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Call from this browser' })).toBeDisabled()
    await press('Retry verification')
    await expect(page.getByRole('button', { name: 'Call from this browser' })).toBeEnabled()
    await expect(page.getByRole('checkbox', { name: /Be the technician too/ })).toBeChecked()
    await press('Call from this browser')

    await expect.poll(() => frames[0]).toBe('session.start')
    const desk = (await store.pool.query('SELECT target, as_tech FROM sandboxes WHERE target IS NOT NULL'))
      .rows[0]
    expect(desk).toEqual({ target: expect.stringMatching(/^client:nj_/), as_tech: true })
    emit({ type: 'session.started' })
    emit({ type: 'session.output_audio.delta', delta: '////' })
    const said = page.getByRole('log')
    hear('Water is dripping through the ceiling by an outlet in 3B.')
    await expect(said).toContainText('Water is dripping through the ceiling by an outlet in 3B.')
    await expect(said).toContainText('214 Pine Street')
    const facts = page.getByRole('region', { name: 'What Nora has understood' })
    await expect(facts).toContainText('Close to electricity')
    await expect(facts).toContainText('3B')
    hear('Yes')
    await expect(said).toContainText(/your name/i)
    hear('Maya Lin')
    await expect(page.getByRole('heading', { name: 'Nora is on the phone with Maya.' })).toBeVisible()
    await press('Mute')
    await expect(page.locator('body')).toHaveAttribute('data-muted', 'true')
    await press('Unmute')
    // Consent is a key press, never the model's reading of a sentence.
    await expect(phone('Maya')).toContainText('1 for yes, 2 for no')
    await expect(page.getByRole('button', { name: 'Keypad 1', exact: true })).toBeInViewport()
    await page.screenshot({ path: info.outputPath('consent.png') })
    await press('Keypad 1')

    await press(/Answer call on Jordan’s phone/)
    await expect(phone('Jordan')).toContainText('You play Jordan now')
    // Twilio drops digits typed before the question starts.
    await expect.poll(() => tw.placed[0]!.said.join(' ')).toContain('Can you take the job')
    for (const key of '127#1') {
      await press('Keypad ' + key)
      const heard = { 1: /How many minutes|confirmed/, 2: /./, 7: /./, '#': /27 minutes/ }[key]!
      await expect.poll(() => tw.placed[0]!.said.join(' ')).toMatch(heard)
    }
    await expect.poll(() => tw.placed[0]!.said.join(' ')).toContain('arrival time is confirmed')
    expect(tw.placed[0]!.said.join(' ')).toContain('3B')

    await press(/Answer call on Maya’s phone/)
    await expect.poll(() => tw.placed[1]!.said.join(' ')).toMatch(/Jordan accepted.*27 minutes/)
    await expect(said).toContainText('27 minutes')
    await page.screenshot({ path: info.outputPath('callback.png') })
    await expect(page.getByRole('heading', { name: 'Jordan will be there in 27 minutes.' })).toBeVisible()
    await press('Disconnect')
    await expect(phone('Maya')).toBeHidden()

    await page.getByRole('link', { name: 'Open the full record' }).click()
    await expect(page.locator('.timeline')).toContainText('Resident callback completed')
    await expect(page.locator('.staff.accepted')).toContainText('27 min')
    await expect(page.locator('.table button')).toHaveCount(1)
    expect(tw.placed.map((c) => [c.options.to, c.options.machineDetection])).toEqual([
      [desk.target, undefined],
      [desk.target, undefined],
    ])
  } finally {
    mock.restoreAll()
    await page.close()
    await stop()
  }
})

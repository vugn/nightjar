import { expect, type Page } from '@playwright/test'
import { hush, test } from './quiet.ts'
import { startStack } from './stack.ts'

test.use({ ignoreHTTPSErrors: true })

async function code(page: Page) {
  const shown = page.locator('.phonecode strong')
  await expect(shown).toHaveText(/^\d{4} \d{4}$/)
  return (await shown.innerText()).replace(' ', '')
}

// Secure cookies, the proxy, form signatures, real TwiML and cross-process events.
test('a call from an ordinary phone shows up only on the screen it is linked to', async ({
  page,
  browser,
}, info) => {
  test.setTimeout(90_000)
  // Without a voice app nobody can take a role, so the whole team is simulated.
  const { url, store, tw, stop } = await startStack('ivr', { TWILIO_TWIML_APP_SID: '' })
  const stranger = await browser.newContext({ ignoreHTTPSErrors: true })
  try {
    await page.goto(url)
    const number = page.getByRole('link', { name: 'Call Nora at +1 (202) 555-0100' }).first()
    await expect(number).toBeVisible()
    await expect(number).toHaveAttribute('href', 'tel:+12025550100')
    await page.getByRole('link', { name: 'Show my call on this screen' }).first().click()

    const pin = await code(page)
    const call = await tw.dial('+12025550199')
    expect(call.said.join(' ')).toContain('eight digit')
    await call.press(pin)
    expect(call.said.join(' ')).toContain('active leak')
    await expect(page.getByRole('region', { name: 'Your phone' })).toContainText('This screen follows along.')
    await call.press('11')
    await call.press('1')
    expect(call.said.join(' ')).toContain('1042')
    await expect(page.getByRole('heading', { name: 'Jordan will be there in 35 minutes.' })).toBeVisible({
      timeout: 20_000,
    })
    await expect(page.locator('.staff').filter({ hasText: 'Alex Park' })).toContainText('No answer')
    await expect(page.locator('.staff').filter({ hasText: 'Jordan Lee' })).toContainText('Coming in 35 min')
    await page.screenshot({ path: info.outputPath('phone-job.png') })
    await call.end()

    await hush(stranger)
    const outsider = await stranger.newPage()
    await outsider.goto(url + '/tickets')
    await expect(outsider.getByRole('heading', { name: 'No calls yet' })).toBeVisible()

    await page.getByText('Call back in another role').click()
    await page.getByLabel('Call as').selectOption('manager')
    await page.getByRole('button', { name: 'Get a code' }).click()
    const again = await code(page)
    const second = await tw.dial('+12025550199')
    await second.press(again)
    const brief = second.said.join(' ')
    expect(brief).toContain('Morning brief')
    expect(brief).toContain('Water leak')
    expect(brief).not.toContain('Ceiling leak')
    await second.end()

    await page.getByRole('link', { name: 'Open the full record' }).click()
    await expect(page.locator('.table button')).toHaveCount(1)
    await expect(page.locator('.timeline')).toContainText('Jordan Lee · accepted · 35 min')
    expect((await store.pool.query("SELECT sid FROM calls WHERE leg != 'inbound'")).rows).toHaveLength(0)
  } finally {
    await stranger.close()
    await page.close()
    await stop()
  }
})

test('a friend’s phone rings as Alex, turns Nora down, and the judge takes the job as Jordan', async ({
  page,
  context,
  browser,
  isMobile,
}, info) => {
  test.setTimeout(90_000)
  const { url, tw, stop } = await startStack('ivr')
  const pocket = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 664 } })
  try {
    await hush(pocket)
    await tw.install(pocket)
    await tw.install(context)
    await page.goto(url + '/desk?follow=1')
    const pin = await code(page)
    const staff = (name: string) => page.locator('.staff').filter({ hasText: name })
    // A computer plays Jordan from the start. A phone has to be told.
    if (isMobile) {
      await page.getByRole('button', { name: 'Use a phone for Jordan' }).click()
      await page.getByRole('button', { name: 'Play Jordan on this screen' }).click()
    }
    await expect(staff('Jordan Lee')).toContainText('Played on this screen')

    const made = page.waitForResponse(
      (r) => r.url().endsWith('/api/devices') && r.request().method() === 'POST',
    )
    await page.getByRole('button', { name: 'Use a phone for Alex' }).click()
    const { key } = await (await made).json()
    const dialog = page.getByRole('dialog', { name: 'Who plays Alex?' })
    await expect(dialog.getByRole('img', { name: /turns a phone into Alex/ })).toBeVisible()
    const friend = await pocket.newPage()
    await friend.goto(url + '/join/' + key)
    await expect(friend.getByRole('heading', { name: 'Tonight you’re Alex Park.' })).toBeVisible()
    await friend.getByRole('button', { name: 'I’m ready' }).click()
    await expect(friend.getByRole('heading', { name: 'You’re on call, Alex.' })).toBeVisible()
    await expect(dialog).toBeHidden()
    await expect(staff('Alex Park')).toContainText('A real phone')
    await expect(staff('Priya Patel')).toContainText('Simulated')

    const call = await tw.dial('+12025550199')
    await call.press(pin)
    await call.press('11')
    // The caller stays on the line and hears every step, so this ends only when they hang up.
    const held = call.press('1')
    await friend.getByRole('button', { name: 'Answer call on Alex’s phone' }).click({ timeout: 20_000 })
    await expect(staff('Alex Park')).toContainText('Talking to Nora')
    await friend.screenshot({ path: info.outputPath('friend.png') })
    await friend.getByRole('button', { name: /I can’t make it/ }).click()
    await expect(staff('Alex Park')).toContainText('Said no')

    await page.getByRole('button', { name: 'Answer call on Jordan’s phone' }).click({ timeout: 20_000 })
    await page.getByRole('button', { name: /I’ll take it/ }).click()
    await page.getByRole('button', { name: '27 min' }).click()
    await page.getByRole('button', { name: /Yes, that’s right/ }).click()
    await expect(page.getByRole('heading', { name: 'Jordan will be there in 27 minutes.' })).toBeVisible()
    await expect
      .poll(() => call.said.join(' '), { timeout: 20_000 })
      .toContain('Estimated arrival in 27 minutes')
    await page.screenshot({ path: info.outputPath('judge.png') })
    await call.end()
    await held
    expect(
      tw.placed.map((c) => c.said.join(' ').includes('3B') || c.said.join(' ').includes('unit')),
    ).toEqual([true, true])
  } finally {
    await pocket.close()
    await page.close()
    await stop()
  }
})

test('a friend takes the job on their own phone and reports the arrival', async ({
  page,
  context,
  browser,
}, info) => {
  test.setTimeout(90_000)
  const { url, tw, stop } = await startStack('ivr')
  const pocket = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 664 } })
  try {
    await hush(pocket)
    await tw.install(pocket)
    await tw.install(context)
    await page.goto(url + '/desk?follow=1')
    const pin = await code(page)
    const made = page.waitForResponse(
      (r) => r.url().endsWith('/api/devices') && r.request().postData()?.includes('alex') === true,
    )
    await page.getByRole('button', { name: 'Use a phone for Alex' }).click()
    const { key } = await (await made).json()
    const friend = await pocket.newPage()
    await friend.goto(url + '/join/' + key)
    await friend.getByRole('button', { name: 'I’m ready' }).click()
    await expect(page.getByRole('dialog')).toBeHidden()

    const call = await tw.dial('+12025550199')
    await call.press(pin)
    await call.press('11')
    const held = call.press('1')
    await friend.getByRole('button', { name: /Answer call/ }).click({ timeout: 20_000 })
    await friend.getByRole('button', { name: /I’ll take it/ }).click()
    await friend.getByRole('button', { name: '15 min' }).click()
    await friend.getByRole('button', { name: /Yes, that’s right/ }).click()
    await expect(friend.getByRole('heading', { name: 'You’re on your way.' })).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Alex will be there in 15 minutes.' })).toBeVisible()
    await friend.screenshot({ path: info.outputPath('friend-going.png') })
    await call.end()
    await held

    await friend.getByRole('button', { name: 'I’m here' }).click()
    await expect(friend.getByRole('heading', { name: 'You made it, Alex.' })).toBeVisible()
    await page.getByRole('link', { name: 'Open the full record' }).click()
    await expect(page.locator('.timeline')).toContainText('Arrival confirmed.')
  } finally {
    await pocket.close()
    await page.close()
    await stop()
  }
})

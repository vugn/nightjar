import { expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { test } from './quiet.ts'

async function checkNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
}

async function runAxeAudit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(result.violations.map((v) => ({ id: v.id, items: v.nodes.map((n) => n.target) }))).toEqual([])
}

test('landing page launches straight into full-screen guided onboarding with zero sign-in friction', async ({
  page,
}, info) => {
  await page.goto('/')
  await expect(
    page.getByRole('heading', {
      name: /Nora gets someone to show up/i,
    }),
  ).toBeVisible()
  await expect(page.getByRole('link', { name: /Watch it in 60 seconds/i })).toBeVisible()
  await expect(page.getByRole('link', { name: 'Call Nora', exact: true })).toBeVisible()
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0)
  await checkNoOverflow(page)

  if (info.project.name === 'Chromium' || info.project.name === 'WebKit mobile') {
    await page.screenshot({ path: info.outputPath('landing.png'), fullPage: true })
  }

  await page.getByRole('link', { name: /Watch it in 60 seconds/i }).click()
  await page.waitForURL('**/desk?start=1')
  await expect(page.getByText(/You’re Maya Lin in Unit 3B/i)).toBeVisible()
  await checkNoOverflow(page)
})

test('full-screen seamless onboarding tutorial from Resident to Technician to Callback', async ({ page }, info) => {
  // Plays every demo clip: the technician phone rings only after about 20 seconds of audio.
  test.setTimeout(120_000)
  await page.goto('/desk?start=1')

  if (info.project.name === 'Chromium') {
    await page.screenshot({ path: info.outputPath('desk-calling.png'), fullPage: true })
  }

  // Step 1: Resident Maya reports leak
  await page.getByRole('button', { name: /Water is coming through my ceiling near the light/i }).click()
  await expect(page.getByText(/Safety warning delivered/i)).toBeVisible({ timeout: 15_000 })

  // Step 2: Seamless handoff to Technician Jordan ringing -> Answer -> Keypad 1 + 27#
  const answerTech = page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ })
  await expect(answerTech).toBeVisible({ timeout: 45_000 })
  if (info.project.name === 'Chromium' || info.project.name === 'WebKit mobile') {
    await page.screenshot({ path: info.outputPath('desk-ringing.png'), fullPage: true })
  }
  await answerTech.click()
  await page.getByRole('button', { name: 'Keypad 1', exact: true }).click()
  await expect(page.getByText(/Dial 2 7 #/i)).toBeVisible()
  await page.getByRole('button', { name: 'Keypad 2', exact: true }).click()
  await page.getByRole('button', { name: 'Keypad 7', exact: true }).click()
  await page.getByRole('button', { name: 'Keypad #', exact: true }).click()

  // Step 3: Resident Maya gets automated ETA callback & all 3 legs remain in right-side transcript
  const answerResident = page.getByRole('button', { name: /Answer call on RESIDENT PHONE/ })
  await expect(answerResident).toBeVisible({ timeout: 40_000 })
  await answerResident.click()
  await expect(page.getByText(/Jordan accepted the job and will arrive at Unit 3B in 27 minutes/i)).toBeVisible({
    timeout: 15_000,
  })
  await expect(page.locator('.transcript')).toContainText('Water is coming through my ceiling, right by the light fixture.')
  await expect(page.locator('.transcript')).toContainText('Pressed 1 · Accepted job.')
  await checkNoOverflow(page)

  // Seamless handoff into clean Live Twilio Voice / Judge Gate stage
  await page.getByRole('button', { name: 'Now try it live' }).click()
  await expect(page.getByText(/Twilio Voice offline/i)).toBeVisible()
  await checkNoOverflow(page)
})

test('editable roster, inline ticket audit log, morning brief download, and session clear', async ({ page }) => {
  await page.goto('/roster')
  await expect(page.getByRole('heading', { name: 'On-call team & shift roster' })).toBeVisible()
  await page.getByLabel('Full name').fill('Samir Patel')
  await page.getByLabel('Dispatch tier').selectOption('primary')
  await page.getByRole('button', { name: 'Add technician' }).click()
  await expect(page.getByText('Samir Patel', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Set off shift' }).first().click()
  await expect(page.getByText('Off shift').first()).toBeVisible()
  await page.getByRole('button', { name: 'Reset defaults' }).click()
  await expect(page.getByText('Samir Patel')).toHaveCount(0)

  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await expect(page.getByText('No tickets yet')).toBeVisible()
  await page.getByRole('link', { name: 'Watch it in 60 seconds' }).click()
  await page.getByRole('button', { name: 'Toggle demo audio' }).click()

  await page.getByRole('button', { name: /Water is coming through my ceiling near the light/i }).click()
  await page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ }).click({ timeout: 25_000 })
  await page.getByRole('button', { name: 'Keypad 1', exact: true }).click()
  await page.getByRole('button', { name: 'Use 27 min ETA' }).click()
  await page.getByRole('button', { name: /Answer call on RESIDENT PHONE/ }).click({ timeout: 20_000 })
  await page.getByRole('link', { name: 'View dispatch record' }).click()

  await page.waitForURL('**/tickets')
  await expect(page.locator('.table button')).toHaveCount(1)
  await expect(page.locator('.staff.accepted')).toContainText('27 min')
  await expect(page.locator('.timeline')).toContainText('Resident callback completed')
  await page.getByRole('button', { name: 'Add neighbor report' }).click()
  await expect(page.getByText(/2 reports/i)).toBeVisible()
  await page.getByRole('button', { name: /Recheck saved facts/ }).click()
  await expect(page.locator('.evidence')).toContainText('Same priority')

  await page.getByText('Morning brief', { exact: true }).click()
  const filePromise = page.waitForEvent('download')
  await page.getByRole('link', { name: /Download brief/ }).click()
  expect((await filePromise).suggestedFilename()).toBe('nightjar-morning.txt')

  await page.getByRole('button', { name: 'Clear session' }).click()
  await page.getByRole('button', { name: 'Delete session' }).click()
  await expect(page.getByText('No tickets yet')).toBeVisible()
})

test('network recovery, theme toggle, mobile viewport overflow, and WCAG AA accessibility', async ({
  page,
  browserName,
}, info) => {
  await page.goto('/')
  await checkNoOverflow(page)
  if (browserName === 'chromium') await runAxeAudit(page)

  await page.goto('/how-it-works')
  await checkNoOverflow(page)
  if (browserName === 'chromium') await runAxeAudit(page)

  await page.route('**/api/session', (route) => route.abort(), { times: 1 })
  await page.goto('/desk?start=1')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('button', { name: /Water is coming through my ceiling near the light/i })).toBeVisible()
  await checkNoOverflow(page)

  if (browserName === 'chromium') {
    await runAxeAudit(page)
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.screenshot({ path: info.outputPath('desk-dark.png'), fullPage: true })
    await page.getByRole('button', { name: 'Switch to light theme' }).click()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
    await page.waitForTimeout(200)
    await runAxeAudit(page)
    await page.getByRole('button', { name: 'Switch to dark theme' }).click()

    await page.goto('/desk?stage=live')
    await runAxeAudit(page)
    await page.goto('/roster')
    await runAxeAudit(page)
    await page.goto('/tickets')
    await runAxeAudit(page)
  } else {
    await page.goto('/desk?stage=live')
    await checkNoOverflow(page)
    await page.goto('/roster')
    await checkNoOverflow(page)
    await page.goto('/tickets')
    await checkNoOverflow(page)
  }
})

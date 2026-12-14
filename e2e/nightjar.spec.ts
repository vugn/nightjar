import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

async function checkNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
}

async function runAxeAudit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(result.violations.map((v) => ({ id: v.id, items: v.nodes.map((n) => n.target) }))).toEqual([])
}

test('landing page launches straight into the dual-phone live stage with zero sign-in friction', async ({ page }, info) => {
  await page.goto('/')
  await expect(
    page.getByRole('heading', {
      name: /Every 2 AM emergency, triaged and dispatched before anyone wakes unnecessarily/i,
    }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: /As Resident/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: /As Technician/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Four night scenarios ready to test' })).toBeVisible()
  await expect(page.getByRole('link', { name: /sign in|sign up/i })).toHaveCount(0)
  await checkNoOverflow(page)

  if (info.project.name === 'Chromium' || info.project.name === 'WebKit mobile') {
    await page.screenshot({ path: info.outputPath('landing.png'), fullPage: true })
  }

  await page.getByRole('link', { name: 'Launch Live Stage' }).first().click()
  await page.waitForURL('**/desk')
  await expect(page.getByLabel('Call choreography steps')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Call Nora (Start Case)' })).toBeVisible()
  await checkNoOverflow(page)

  // Deep link directly into the technician job-offer step from landing
  await page.goto('/desk?demo=tech')
  await expect(page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ })).toBeVisible({ timeout: 15_000 })
})

test('interactive split dual-phone choreography across all four study cases and integrated dispatch audit', async ({
  page,
}, info) => {
  test.setTimeout(90_000)
  await page.goto('/desk')

  // 1. Ceiling leak (P1): Resident call -> Tech rings -> Keypad 1 + 27# -> Callback -> Neighbor merge + Replay -> Arrival -> Resolve
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await expect(page.getByRole('log').first()).toContainText('What’s going on?')
  if (info.project.name === 'Chromium') {
    await page.screenshot({ path: info.outputPath('desk-calling.png'), fullPage: true })
  }

  await page.getByRole('button', { name: /Water is coming through my ceiling/ }).click()
  await page.getByRole('button', { name: '3B', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()

  const answerTech = page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ })
  await expect(answerTech).toBeVisible({ timeout: 15_000 })
  if (info.project.name === 'Chromium' || info.project.name === 'WebKit mobile') {
    await page.screenshot({ path: info.outputPath('desk-ringing.png'), fullPage: true })
  }
  await answerTech.click()
  await page.getByRole('button', { name: 'Keypad 1', exact: true }).click()
  await expect(page.getByText(/How many minutes until you arrive/i)).toBeVisible()
  await page.getByRole('button', { name: 'Keypad 2', exact: true }).click()
  await page.getByRole('button', { name: 'Keypad 7', exact: true }).click()
  await page.getByRole('button', { name: 'Keypad #', exact: true }).click()

  const answerResident = page.getByRole('button', { name: /Answer call on RESIDENT PHONE/ })
  await expect(answerResident).toBeVisible({ timeout: 15_000 })
  await answerResident.click()
  await expect(page.getByRole('log').filter({ hasText: 'Nora · Callback' })).toContainText('27 minutes')
  await page.getByRole('button', { name: 'Finish callback' }).click()

  // LiveDispatchPanel directly below shows ETA, timeline, neighbor merge, and rule recheck
  await expect(page.locator('.staff.accepted')).toContainText('27 min')
  await expect(page.locator('.timeline')).toContainText('Resident callback completed')
  await page.getByRole('button', { name: 'Add neighbor report' }).click()
  await expect(page.getByText(/2 reports/i)).toBeVisible()
  await page.getByRole('button', { name: /Recheck saved facts/ }).click()
  await expect(page.locator('.evidence')).toContainText('Same priority')

  await page.getByRole('button', { name: 'Run arrival check' }).click()
  await expect(answerResident).toBeVisible({ timeout: 10_000 })
  await answerResident.click()
  await page.getByRole('button', { name: 'Keypad 1', exact: true }).click()
  await page.getByRole('button', { name: 'Resolve ticket' }).click()

  // 2. Gas odor (P0): safety hold, no technician ringing
  await page.getByRole('button', { name: 'Gas odor (P0)' }).click()
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await page.getByRole('button', { name: /I think I smell gas/ }).click()
  await expect(page.getByRole('log').first()).toContainText('Leave the building now')
  await expect(page.getByText('P0 · SAFETY HOLD')).toBeVisible()
  await expect(page.getByText('No technician dispatched')).toBeVisible()
  await expect(answerTech).toHaveCount(0)

  // 3. Dishwasher (P3): routine morning queue, nobody woken
  await page.getByRole('button', { name: 'Dishwasher (P3)' }).click()
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await page.getByRole('button', { name: /My dishwasher won’t drain/ }).click()
  await page.getByRole('button', { name: 'No', exact: true }).click()
  await page.getByRole('button', { name: '3B', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(page.getByText('P3 · MORNING QUEUE')).toBeVisible()
  await expect(page.getByText('Nobody woken tonight')).toBeVisible()

  // 4. Spanish + Escalation: Spanish triage -> Jordan declines -> Dana approves Acme Plumbing
  await page.getByRole('button', { name: 'Spanish + Escalation' }).click()
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await page.getByRole('button', { name: /Está cayendo agua del techo/ }).click()
  await page.getByRole('button', { name: '2B', exact: true }).click()
  await page.getByRole('button', { name: 'Sí', exact: true }).click()
  await page.getByRole('button', { name: 'Sí', exact: true }).click()

  await expect(answerTech).toBeVisible({ timeout: 15_000 })
  await page.getByRole('button', { name: /Decline call on TECHNICIAN PHONE/ }).click()
  const approveAcme = page.getByRole('button', { name: 'Approve Acme Plumbing' })
  await expect(approveAcme).toBeVisible({ timeout: 15_000 })
  await approveAcme.click()
  await expect(page.getByText('Acme Plumbing assigned')).toBeVisible({ timeout: 15_000 })
  await checkNoOverflow(page)
})

test('editable roster, ticket log, morning brief download, and session clear', async ({ page }) => {
  await page.goto('/desk')

  // Editable on-call roster
  await page.getByRole('link', { name: 'Roster' }).first().click()
  await expect(page.getByRole('heading', { name: 'On-call team & shift roster' })).toBeVisible()
  await page.getByLabel('Full name').fill('Samir Patel')
  await page.getByLabel('Dispatch tier').selectOption('primary')
  await page.getByRole('button', { name: 'Add technician' }).click()
  await expect(page.getByText('Samir Patel', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Set off shift' }).first().click()
  await expect(page.getByText('Off shift').first()).toBeVisible()
  await page.getByRole('button', { name: 'Reset defaults' }).click()
  await expect(page.getByText('Samir Patel')).toHaveCount(0)

  // Ticket log starts empty -> run quick technician demo -> inspect -> download brief -> clear
  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await expect(page.getByText('No tickets yet')).toBeVisible()
  await page.getByRole('link', { name: 'Go to Live Stage' }).click()
  await page.getByRole('button', { name: 'Skip to technician offer' }).click()
  await page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ }).click({ timeout: 15_000 })
  await page.getByRole('button', { name: '1 · Accept job' }).click()
  await page.getByRole('button', { name: '27 min' }).click()
  await expect(page.locator('.staff.accepted')).toContainText('27 min', { timeout: 15_000 })

  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await expect(page.locator('.table button')).toHaveCount(1)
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
  await page.goto('/desk')
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('button', { name: 'Call Nora (Start Case)' })).toBeVisible()
  await checkNoOverflow(page)

  if (browserName === 'chromium') {
    await runAxeAudit(page)
    await page.getByRole('button', { name: 'Switch to dark theme' }).click()
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.waitForTimeout(200)
    await runAxeAudit(page)
    await page.screenshot({ path: info.outputPath('desk-dark.png'), fullPage: true })
    await page.getByRole('button', { name: 'Switch to light theme' }).click()

    await page.getByRole('link', { name: 'Roster' }).first().click()
    await runAxeAudit(page)
    await page.getByRole('link', { name: 'Ticket log' }).first().click()
    await runAxeAudit(page)
  } else {
    await page.getByRole('link', { name: 'Roster' }).first().click()
    await checkNoOverflow(page)
    await page.getByRole('link', { name: 'Ticket log' }).first().click()
    await checkNoOverflow(page)
  }
})

import { test, expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'

type DemoRoleName = 'Property Manager (Admin)' | 'Resident (Unit 3B)' | 'On-Call Technician'

const roleFirstName: Record<DemoRoleName, string> = {
  'Property Manager (Admin)': 'Dana',
  'Resident (Unit 3B)': 'Maya',
  'On-Call Technician': 'Jordan',
}

async function signInDemo(page: Page, role: DemoRoleName) {
  await page.goto('/sign-in')
  await expect(page.getByRole('heading', { name: 'Sign in to Nightjar' })).toBeVisible()
  await page.getByRole('button', { name: 'Sign in as ' + roleFirstName[role] }).click()
  await page.waitForURL('**/desk')
  await expect(page.getByRole('button', { name: 'Interactive phones' })).toBeVisible()
}

async function checkNoOverflow(page: Page) {
  expect(await page.evaluate(() => document.body.scrollWidth <= innerWidth)).toBe(true)
}

async function runAxeAudit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(result.violations.map((v) => ({ id: v.id, items: v.nodes.map((n) => n.target) }))).toEqual([])
}

test('landing page, auth gating, and three role-seeded workspaces', async ({ page }, info) => {
  await page.goto('/')
  await expect(
    page.getByRole('heading', {
      name: /Every 2 AM emergency, triaged and dispatched before anyone wakes unnecessarily/i,
    }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: /As Resident/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: /As Technician/i })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Pre-seeded demo accounts' })).toBeVisible()
  await checkNoOverflow(page)

  if (info.project.name === 'Chromium' || info.project.name === 'WebKit mobile') {
    await page.screenshot({ path: info.outputPath('landing.png'), fullPage: true })
  }

  // Unauthenticated workspace redirects to /sign-in and has zero public sign-up controls
  await page.goto('/desk')
  await page.waitForURL('**/sign-in')
  if (info.project.name === 'Chromium') {
    await page.screenshot({ path: info.outputPath('signin.png'), fullPage: true })
  }
  await expect(page.getByText(/Sign-Up Disabled/i)).toBeVisible()
  await expect(page.getByRole('link', { name: /sign up|create account|register/i })).toHaveCount(0)
  await expect(page.getByRole('button', { name: /sign up|create account|register/i })).toHaveCount(0)

  // Resident role
  await signInDemo(page, 'Resident (Unit 3B)')
  await expect(page.getByRole('heading', { name: /Resident Console · Maya Lin/ })).toBeVisible()
  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await expect(page.locator('.table button')).toHaveCount(2)
  await page.getByRole('link', { name: 'Roster' }).first().click()
  await expect(page.getByText(/Read-only view/i)).toBeVisible()
  await expect(page.getByRole('button', { name: /Add technician/i })).toHaveCount(0)
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.waitForURL('**/sign-in')

  // Technician role loads live incoming OFFERED call ringing on Right Phone
  await signInDemo(page, 'On-Call Technician')
  await expect(page.getByRole('heading', { name: /Technician Shift View · Jordan Lee/ })).toBeVisible()
  await expect(page.getByRole('button', { name: /Answer call on TECHNICIAN PHONE/ })).toBeVisible()
  await page.getByRole('button', { name: 'Sign out' }).click()
  await page.waitForURL('**/sign-in')

  // Admin role sees 3 pre-seeded tickets
  await signInDemo(page, 'Property Manager (Admin)')
  await expect(page.getByRole('heading', { name: /Property Manager Console · Dana Reed/ })).toBeVisible()
  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await expect(page.locator('.table button')).toHaveCount(3)
})

test('interactive split dual-phone choreography across all four study cases', async ({ page }, info) => {
  test.setTimeout(90_000)
  await signInDemo(page, 'Property Manager (Admin)')

  // 1. Ceiling leak (P1): full Resident focus -> auto handoff -> Tech rings -> Keypad 1 + 27# -> Callback -> Arrival -> Resolve
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await expect(page.getByRole('log')).toContainText('What’s going on?')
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

  await page.getByRole('button', { name: 'Run arrival check' }).click()
  await expect(answerResident).toBeVisible({ timeout: 10_000 })
  await answerResident.click()
  await page.getByRole('button', { name: 'Keypad 1', exact: true }).click()
  await page.getByRole('button', { name: 'Resolve ticket' }).click()

  // 2. Gas odor (P0): evacuation script on Left Phone, safety lock (no technician ring) on Right Phone
  await page.getByRole('button', { name: 'Gas odor (P0)' }).click()
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await page.getByRole('button', { name: /I think I smell gas/ }).click()
  await expect(page.getByRole('log').first()).toContainText('Leave the building now')
  await expect(page.getByText('P0 · SAFETY HOLD')).toBeVisible()
  await expect(page.getByText('No technician dispatched')).toBeVisible()
  await expect(answerTech).toHaveCount(0)

  // 3. Dishwasher (P3): routine deferral to 8 AM, zero wake-ups on Right Phone
  await page.getByRole('button', { name: 'Dishwasher (P3)' }).click()
  await page.getByRole('button', { name: 'Call Nora (Start Case)' }).click()
  await page.getByRole('button', { name: /My dishwasher won’t drain/ }).click()
  await page.getByRole('button', { name: 'No', exact: true }).click()
  await page.getByRole('button', { name: '3B', exact: true }).click()
  await page.getByRole('button', { name: 'Yes', exact: true }).click()
  await expect(page.getByText('P3 · MORNING QUEUE')).toBeVisible()
  await expect(page.getByText('Nobody woken tonight')).toBeVisible()

  // 4. Spanish + Escalation: Spanish intake -> Jordan declines -> Dana Reed approves Acme Plumbing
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

test('admin roster editing, morning brief, switchboard controls, and session reset', async ({
  page,
}, info) => {
  await signInDemo(page, 'Property Manager (Admin)')

  // Admin Roster CRUD + dispatch reset
  await page.getByRole('link', { name: 'Roster' }).first().click()
  await expect(page.getByRole('heading', { name: 'On-call team & shift roster' })).toBeVisible()
  if (info.project.name === 'Chromium') {
    await page.screenshot({ path: info.outputPath('roster.png'), fullPage: true })
  }
  await page.getByLabel('Full name').fill('Samir Patel')
  await page.getByLabel('Dispatch tier').selectOption('primary')
  await page.getByRole('button', { name: 'Add technician' }).click()
  await expect(page.getByText('Samir Patel', { exact: true })).toBeVisible()
  await page.getByRole('button', { name: 'Set off shift' }).first().click()
  await expect(page.getByText('Off shift').first()).toBeVisible()
  await page.getByRole('button', { name: 'Reset defaults' }).click()
  await expect(page.getByText('Samir Patel')).toHaveCount(0)

  // Ticket log + Morning brief download + Clear session + Reseed
  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await page.getByText('Morning brief', { exact: true }).click()
  const filePromise = page.waitForEvent('download')
  await page.getByRole('link', { name: /Download brief/ }).click()
  expect((await filePromise).suggestedFilename()).toBe('nightjar-morning.txt')

  await page.getByRole('button', { name: 'Clear session' }).click()
  await page.getByRole('button', { name: 'Delete session' }).click()
  await expect(page.getByText('No tickets yet')).toBeVisible()

  // Switchboard tab: ETA validation, neighbor merge, recheck facts, replay & Escape focus
  await page.getByRole('link', { name: 'Live Demo' }).first().click()
  await page.getByRole('button', { name: 'Switchboard', exact: true }).click()
  await expect(page.getByRole('heading', { name: 'Night dispatch' })).toBeVisible()
  const tryBtn = page.getByRole('button', { name: 'Try a call' })
  await tryBtn.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(tryBtn).toBeFocused()

  await tryBtn.click()
  await page.getByRole('button', { name: /Skip to the technician role/ }).click()
  await expect(page.getByRole('button', { name: 'Accept job' })).toBeVisible()
  const eta = page.getByRole('spinbutton')
  await eta.fill('0')
  await page.getByRole('button', { name: 'Accept job' }).click()
  await expect(eta).toHaveAttribute('aria-invalid', 'true')
  await expect(eta).toBeFocused()
  await expect(page.locator('#eta-error')).toContainText('1 to 240')
  await eta.fill('27')
  await eta.blur()
  await expect(page.locator('#eta-error')).toHaveCount(0)
  await page.getByRole('button', { name: 'Accept job' }).click()
  await expect(page.locator('.staff.accepted')).toContainText('27 min')
  await expect(page.locator('.timeline')).toContainText('Resident callback completed')
  await page.getByRole('button', { name: 'Add neighbor report' }).click()
  await expect(page.locator('.offer')).toContainText('2 reports')
  await page.getByRole('button', { name: /Recheck saved facts/ }).click()
  await expect(page.locator('.evidence')).toContainText('Same priority')

  await page.getByRole('link', { name: 'Ticket log' }).first().click()
  await page.getByRole('button', { name: 'Clear session' }).click()
  await page.getByRole('button', { name: 'Delete session' }).click()
  await expect(page.getByText('No tickets yet')).toBeVisible()
  await page.getByRole('button', { name: 'Load role samples' }).click()
  await expect(page.locator('.table button')).toHaveCount(3)
})

test('network recovery, theme toggle, mobile viewport overflow, and WCAG AA accessibility', async ({
  page,
  browserName,
}, info) => {
  await page.goto('/')
  await checkNoOverflow(page)
  if (browserName === 'chromium') await runAxeAudit(page)

  await page.goto('/sign-in')
  await checkNoOverflow(page)
  if (browserName === 'chromium') await runAxeAudit(page)

  await page.route('**/api/session', (route) => route.abort(), { times: 1 })
  await page.goto('/sign-in')
  await page.getByRole('button', { name: 'Sign in as Dana' }).click()
  await page.waitForURL('**/desk')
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

    await page.getByRole('button', { name: 'Switchboard', exact: true }).click()
    await runAxeAudit(page)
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

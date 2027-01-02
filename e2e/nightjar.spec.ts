import { expect, type Page } from '@playwright/test'
import AxeBuilder from '@axe-core/playwright'
import { test } from './quiet.ts'

// Polled, because the sheet slides in from the side.
const checkNoOverflow = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
    .toBeLessThanOrEqual(0)

async function runAxeAudit(page: Page) {
  const result = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
    .analyze()
  expect(result.violations.map((v) => ({ id: v.id, items: v.nodes.map((n) => n.target) }))).toEqual([])
}

const scene = (page: Page) => page.locator('.scene .poster')

test('the landing page tells one night from top to bottom and starts the film in one click', async ({
  page,
}, info) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Nora gets someone to show up.' })).toBeVisible()
  await expect(page.getByText('The phone line is offline in this build.').first()).toBeVisible()
  await expect(page.getByRole('link', { name: /sign in|sign up|call nora/i })).toHaveCount(0)
  await checkNoOverflow(page)
  await page.screenshot({ path: info.outputPath('landing.png') })

  for (const title of [
    '2:07 AM. Water is coming through the ceiling in 3B.',
    'A written rule decides how urgent it is.',
    'Then she starts calling people.',
    'Maya hears a name and a time.',
    'By morning, it’s one page.',
    'Your turn. Tell her something’s leaking.',
  ]) {
    const heading = page.getByRole('heading', { level: 2, name: title })
    await heading.scrollIntoViewIfNeeded()
    await expect(heading).toBeInViewport()
  }
  await checkNoOverflow(page)

  await page.evaluate(() => scrollTo(0, 0))
  await page.getByRole('link', { name: 'Watch a night in one minute' }).first().click()
  // A click is enough to start the night by itself, sound included.
  await expect(page.getByRole('heading', { name: 'You’re Maya, in 3B. Nora just picked up.' })).toBeVisible()
  await checkNoOverflow(page)
})

test('the one-minute night: Maya reports, two people fail, Jordan types an arrival time, Maya hears it', async ({
  page,
  isMobile,
}, info) => {
  // Includes Nora's speech, two failed calls and the callback at the pace visitors see them.
  test.setTimeout(120_000)
  // Playwright's own scripts count as a click, and after a click the night starts by itself.
  await page.addInitScript(() => Object.defineProperty(navigator, 'userActivation', { value: undefined }))
  // What a small laptop or an iPhone leaves of the screen once the browser has taken its bars.
  await page.setViewportSize(isMobile ? { width: 390, height: 664 } : { width: 1366, height: 650 })
  await page.goto('/desk?start=1')
  const title = (name: string) => page.getByRole('heading', { level: 1, name })
  const press = (name: string) => page.getByRole('button', { name, exact: true }).click()
  const inReach = (name: string | RegExp) =>
    expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1, timeout: 40_000 })
  await expect(title('One night, one minute.')).toBeVisible()
  await inReach('Start the night')
  await press('Start the night')
  await inReach('Tell her about the leak')
  await press('Tell her about the leak')
  await expect(title('Maya reports the leak.')).toBeVisible()
  const transcript = page.getByRole('log')
  await expect(transcript).toContainText('right by the light fixture')
  await press('Pause')
  await press('Continue')

  await expect(title('Nora starts calling the team.')).toBeVisible({ timeout: 45_000 })
  const team = page.getByRole('region', { name: 'Who Nora called' })
  await expect(team).toContainText('Ringing')
  await checkNoOverflow(page)
  await expect(team).toContainText('No answer')
  await expect(team).toContainText('Said no', { timeout: 15_000 })

  await inReach('Answer call on Jordan’s phone')
  await press('Answer call on Jordan’s phone')
  await expect(title('Take the job, or turn it down.')).toBeVisible()
  await inReach(/I can’t make it/)
  await page.screenshot({ path: info.outputPath('offer.png') })
  await page.getByRole('button', { name: /I’ll take it/ }).click()
  await inReach(isMobile ? 'Say 27 minutes' : 'Keypad #')
  for (const key of '27#') await press('Keypad ' + key)
  await expect(title('Jordan is on the way.')).toBeVisible()
  await expect(team).toContainText('Coming in 27 min')

  await inReach('Answer call on Maya’s phone')
  await press('Answer call on Maya’s phone')
  await expect(title('A name and a time.')).toBeVisible()
  await expect(page.getByRole('region', { name: 'Maya’s phone' })).toContainText('27 min')
  await expect(transcript).toContainText('will arrive at Unit 3B in 27 minutes')
  await expect(title('Somebody showed up.')).toBeVisible({ timeout: 20_000 })
  await expect(page.locator('main')).toHaveAttribute('data-hour', 'morning')
  await checkNoOverflow(page)
  await page.screenshot({ path: info.outputPath('morning.png') })

  await page.getByRole('button', { name: 'Whole transcript' }).click()
  await expect(transcript).toContainText('right by the light fixture')
  await expect(page.getByRole('link', { name: 'Open the live desk' })).toBeVisible()
  await page.getByRole('link', { name: 'See the record' }).click()
  await expect(page.locator('.staff.accepted')).toContainText('27 min')
  await expect(page.locator('.timeline')).toContainText('Resident callback completed')
  await expect(page.locator('.timeline')).toContainText('Arrival confirmed.')
})

test('the team can change, and every run leaves a record that can be checked, downloaded and erased', async ({
  page,
}) => {
  test.setTimeout(60_000)
  await page.goto('/roster')
  await expect(page.getByRole('heading', { name: 'Who gets woken up tonight.' })).toBeVisible()
  await page.getByLabel('Name', { exact: true }).fill('Samir Patel')
  await page.getByLabel('When Nora calls them').selectOption('primary')
  await page.getByRole('button', { name: 'Add technician' }).click()
  await expect(page.getByText('Samir Patel joined the team.')).toBeVisible()
  await page.getByRole('switch', { name: 'Alex Park on shift' }).click()
  await expect(page.getByText('Alex Park is off shift, so Nora won’t call.')).toBeVisible()
  await expect(page.getByRole('switch', { name: 'Alex Park on shift' })).not.toBeChecked()
  await page.getByRole('button', { name: 'Remove Samir Patel' }).click()
  await expect(page.getByRole('switch', { name: 'Samir Patel on shift' })).toHaveCount(0)
  // The visitor plays Jordan in the one-minute night, so it waits until Jordan is back.
  await page.getByRole('switch', { name: 'Jordan Lee on shift' }).click()
  await expect(page.getByText('Jordan Lee is off shift, so Nora won’t call.')).toBeVisible()
  await page.goto('/desk?start=1')
  await page.getByRole('link', { name: 'Change tonight’s team' }).click()
  await page.getByRole('button', { name: 'Reset the team' }).click()
  await expect(page.getByRole('switch', { name: 'Alex Park on shift' })).toBeChecked()

  await page.goto('/tickets')
  await expect(page.getByRole('heading', { name: 'No calls yet' })).toBeVisible()
  await expect(
    page.getByRole('main').getByRole('link', { name: 'Watch a night in one minute' }),
  ).toBeVisible()
  const run = await page.request.post('/api/command', {
    headers: { 'x-nightjar': '1', 'idempotency-key': crypto.randomUUID() },
    data: { kind: 'demo', scenario: 'leak', guided: false },
  })
  expect(run.status()).toBe(200)
  await expect(page.locator('.table button')).toHaveCount(1)
  await expect(page.locator('.staff.accepted')).toContainText('35 min', { timeout: 30_000 })
  await expect(page.locator('.timeline')).toContainText('Resident callback completed')
  await page.getByRole('button', { name: 'Add neighbor report' }).click()
  await expect(page.getByText(/2 reports/)).toBeVisible()
  await page.getByRole('button', { name: 'Recheck saved facts' }).click()
  await expect(page.locator('.evidence')).toContainText('Same priority')

  await page.getByText('Morning brief', { exact: true }).click()
  const file = page.waitForEvent('download')
  await page.getByRole('link', { name: 'Download the brief' }).click()
  expect((await file).suggestedFilename()).toBe('nightjar-morning.txt')

  await page.getByRole('button', { name: 'Clear session' }).click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  await expect(page.locator('.table button')).toHaveCount(1)
  await page.getByRole('button', { name: 'Clear session' }).click()
  await page.getByRole('button', { name: 'Delete everything' }).click()
  await expect(page.getByRole('heading', { name: 'No calls yet' })).toBeVisible()
})

test('a lost connection recovers, and every page fits and passes WCAG AA by night and by day', async ({
  page,
  browserName,
  isMobile,
}) => {
  test.setTimeout(120_000)
  await page.route('**/api/session', (route) => route.abort(), { times: 1 })
  await page.goto('/desk')
  await expect(page.getByRole('heading', { name: 'The desk couldn’t connect.' })).toBeVisible()
  await page.getByRole('button', { name: 'Retry' }).click()
  await expect(page.getByRole('heading', { name: 'Tonight’s on-call team' })).toBeVisible()

  // Every wait and every view has a still picture for machines that can't draw the scene.
  const pages = ['/', '/desk', '/desk?start=1', '/tickets', '/roster', '/how-it-works', '/join/ended']
  for (const theme of ['dark', 'light'] as const) {
    for (const path of pages) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await checkNoOverflow(page)
      if (browserName !== 'chromium') continue
      await expect(scene(page)).toBeVisible()
      // Colours fade between themes, and contrast only counts once they have settled.
      await page.waitForTimeout(1500)
      await runAxeAudit(page)
    }
    if (theme === 'light') break
    await page.goto('/how-it-works')
    await expect(page.locator('html')).toHaveClass(/dark/)
    await page.getByRole('button', { name: 'Switch to light theme' }).click()
    await expect(page.locator('html')).not.toHaveClass(/dark/)
  }
  if (!isMobile) return
  await page.goto('/')
  await page.getByRole('button', { name: 'Open menu' }).click()
  await page.getByRole('navigation', { name: 'Menu' }).getByRole('link', { name: 'Team' }).click()
  await expect(page.getByRole('heading', { name: 'Who gets woken up tonight.' })).toBeVisible()
})

test('a computer too slow for the 3D scene gets still pictures', async ({ page }) => {
  await page.addInitScript(() => {
    const next = window.requestAnimationFrame.bind(window)
    window.requestAnimationFrame = (run) =>
      next((t) => {
        const from = performance.now()
        while (document.querySelector('.scene[data-live=true]') && performance.now() - from < 120);
        run(t)
      })
  })
  await page.goto('/')
  const scene = page.locator('.scene')
  const live = await expect(scene)
    .toHaveAttribute('data-live', 'true')
    .then(
      () => true,
      () => false,
    )
  test.skip(!live, 'This browser has no 3D here')
  await expect(scene).toHaveAttribute('data-live', 'false', { timeout: 15_000 })
  await expect(page.locator('.scene .poster')).toBeVisible()
})

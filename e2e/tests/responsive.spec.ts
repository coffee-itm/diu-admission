import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import {
  CANDIDATE,
  CONSOLE,
  consoleLogin,
  createAdminCli,
  openSlotNow,
  publishExam,
  registerAndStart,
  signUpCandidate,
  sql,
  staffApi,
  uniq,
} from '../utils'

// Every screen must work at phone / tablet / desktop widths (§15.5): no horizontal page scroll, no critical a11y issues.
const noHorizontalScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)
const critical = async (page: Page) =>
  (await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze()).violations
    .filter((v) => v.impact === 'critical')
    .map((v) => `${v.id}: ${v.nodes[0]?.html}`)

test('candidate public pages fit the screen', async ({ page }) => {
  for (const path of ['/', '/signup', '/login', '/forgot']) {
    await page.goto(`${CANDIDATE}${path}`)
    await page.locator('main').waitFor()
    expect(await noHorizontalScroll(page), path).toBe(true)
    expect(await critical(page), path).toEqual([])
  }
})

// R-067: every step of the guided sign-up. Resize only (a reload would return to step 1); never POSTs.
test('sign-up fits at every step from 360 to 768 px', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sets its own viewports')
  await page.goto(`${CANDIDATE}/signup`)
  const stepCheck = async (label: string) => {
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      expect(await noHorizontalScroll(page), `${label} @${width}px`).toBe(true)
    }
    expect(await critical(page), label).toEqual([])
  }
  await stepCheck('/signup step 1')
  await page.getByTestId('su-name').fill('Rahima Khatun')
  await page.getByTestId('su-email').fill('rahima@e2e.test')
  await page.getByTestId('su-phone').fill('01712345678')
  await page.getByTestId('su-password').fill('e2e-Correct-horse-staple-42')
  await page.getByTestId('su-next').click()
  await expect(page.getByTestId('su-ssc')).toBeVisible()
  await stepCheck('/signup step 2')
  await page.getByTestId('su-ssc').fill('5')
  await page.getByTestId('su-hsc').fill('4.83')
  await page.getByTestId('su-next').click()
  await expect(page.getByTestId('su-submit')).toBeVisible()
  await stepCheck('/signup step 3')
})

// R-070: axe only. The overflow half of this test ran under Pixel 5 emulation, whose mobile viewport meta hides
// overflow the R-066 audit measured; 'every console route fits at 360 / 390 / 430 / 768' (resize-based) covers it.
const seriousOrWorse = async (page: Page) =>
  (
    await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  ).violations
    .filter((v) => v.impact === 'critical' || v.impact === 'serious')
    .map((v) => `${v.id}: ${v.nodes[0]?.html}`)

test('console pages have no serious or critical accessibility violations', async ({ page }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  await consoleLogin(page, admin)
  for (const path of [
    '/',
    '/questions',
    '/reviews',
    '/exams',
    '/exams/new',
    '/live',
    '/integrity',
    '/results',
    '/analytics',
    '/users',
    '/org',
    '/settings',
    '/audit',
    '/health',
    '/gallery',
  ]) {
    await page.goto(`${CONSOLE}${path}`)
    await page.locator('main').waitFor()
    await page.waitForLoadState('networkidle')
    expect(await seriousOrWorse(page), path).toEqual([])
  }
})

// R-066: the four phone/tablet widths of the redesign audit. Sets its own viewport, so it runs once (desktop project).
const WIDTHS = [360, 390, 430, 768]
const fitsAtEveryWidth = async (page: Page, label: string, revisit?: () => Promise<void>) => {
  for (const width of WIDTHS) {
    await page.setViewportSize({ width, height: 900 })
    await revisit?.()
    await page.locator('main').waitFor()
    expect(await noHorizontalScroll(page), `${label} @${width}px`).toBe(true)
  }
}

test('every candidate route fits at 360 / 390 / 430 / 768', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sets its own viewports')
  test.setTimeout(180_000) // 40 full navigations plus registration and exam startup; keep per-action limits.
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const { examId, slotId } = await publishExam(api, token)

  for (const path of ['/', '/login', '/signup', '/verify', '/forgot', '/reset'])
    await fitsAtEveryWidth(page, path, () => page.goto(`${CANDIDATE}${path}`).then(() => undefined))

  await signUpCandidate(page)
  await page.getByTestId('dash-name').waitFor()
  await fitsAtEveryWidth(page, '/dashboard', () => page.reload().then(() => undefined))

  // Register for the slot, open it, and stop on the pre-check.
  await page.setViewportSize({ width: 1280, height: 900 })
  await sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${slotId}`
  await page.reload()
  const card = page.getByTestId(`exam-${examId}`)
  await card.getByTestId('slot-select').selectOption(slotId)
  await card.getByTestId('register-slot').click()
  await expect(card.getByText('Registered', { exact: true })).toBeVisible()
  await openSlotNow(slotId)
  await page.reload()
  await page.getByTestId(`exam-${examId}`).getByTestId('start-exam').click()
  await page.getByTestId('declaration').waitFor()
  const precheckUrl = page.url()
  await fitsAtEveryWidth(page, '/exam/:id/precheck', () => page.reload().then(() => undefined))

  // No session yet: these render their "nothing here" states.
  for (const path of ['/submitted', '/result'])
    await fitsAtEveryWidth(page, path, () => page.goto(`${CANDIDATE}${path}`).then(() => undefined))

  // The exam screen, started at 360 px; widening afterwards keeps the same session. Last: it leaves an active session.
  await page.goto(precheckUrl)
  await page.setViewportSize({ width: WIDTHS[0]!, height: 900 })
  await page.getByTestId('declaration').check()
  await page.getByTestId('begin-exam').click()
  await expect(page.getByTestId('q-stem')).toBeVisible()
  for (const width of WIDTHS) {
    // The exam screen goes fullscreen, and a fullscreen window cannot be resized: leave it first.
    await page.evaluate(() => document.fullscreenElement && document.exitFullscreen())
    await page.setViewportSize({ width, height: 900 })
    await expect(page.getByTestId('exam-screen')).toBeVisible()
    expect(await noHorizontalScroll(page), `/exam/:id @${width}px`).toBe(true)
  }
})

test('console home fits at 360 / 390 / 430 / 768', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'sets its own viewports')
  const admin = uniq('admin')
  createAdminCli(admin)
  await consoleLogin(page, admin)
  await fitsAtEveryWidth(page, 'console /', () => page.goto(`${CONSOLE}/`).then(() => undefined))
})

// R-069: every console page at the phone/tablet widths. Runs on the desktop project and resizes the window: the old
// test above ran under Pixel 5 emulation (mobile viewport meta), which hid the overflow the R-066 audit measured.
test('every console route fits at 360 / 390 / 430 / 768', async ({ page, browser }) => {
  test.skip(test.info().project.name !== 'desktop', 'sets its own viewports')
  test.setTimeout(420_000) // ~22 routes x 4 widths
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const { examId, slotId } = await publishExam(api, token)
  // One submitted session (a result row) whose termination reason is a long unbreakable string, so the Results and
  // Integrity card layouts render real rows at 360 px.
  const cand = await (await browser.newContext()).newPage()
  await signUpCandidate(cand)
  await registerAndStart(cand, examId, slotId)
  for (let i = 0; i < 5; i++) {
    await cand.getByTestId('option-0').click()
    if (i < 4) await cand.getByTestId('next').click()
  }
  await cand.getByTestId('finish').click()
  await cand.getByTestId('submit-confirm').click()
  await expect(cand.getByTestId('submitted')).toBeVisible()
  await sql`update app.sessions set terminated_reason = ${'x'.repeat(160)} where exam_id = ${examId}`
  const [question] = await sql`select id from app.questions limit 1`
  await consoleLogin(page, admin)
  const routes = [
    '/',
    '/questions',
    '/questions/new',
    ...(question ? [`/questions/${question.id}`] : []),
    '/reviews',
    '/exams',
    '/exams/new',
    `/exams/${examId}`,
    '/live',
    '/integrity',
    `/integrity?exam=${examId}`,
    `/results?exam=${examId}`,
    '/results',
    '/analytics',
    `/analytics?exam=${examId}`,
    '/ask',
    '/users',
    '/org',
    '/settings',
    '/audit',
    '/health',
    '/gallery',
  ]
  // One navigation per route; the widths only resize the window (CSS is responsive). A reload per width made ~90 token
  // refreshes and tripped the production auth rate limit on the Docker stack.
  for (const path of routes) {
    let loaded = false
    await fitsAtEveryWidth(page, `console ${path}`, async () => {
      if (!loaded) {
        await page.goto(`${CONSOLE}${path}`)
        loaded = true
      }
      await page.locator('main').waitFor()
      await page.waitForLoadState('networkidle')
      // The seeded rows must really be on screen (card layout under sm), or the check proves nothing.
      const phone = page.viewportSize()!.width < 640
      if (path === `/results?exam=${examId}`)
        await expect(page.getByRole('list', { name: 'Merit list' })).toBeVisible({ visible: phone })
      if (path === `/integrity?exam=${examId}`)
        await expect(page.getByRole('list', { name: 'Sessions by risk' }).getByText('x'.repeat(160))).toBeVisible({
          visible: phone,
        })
    })
  }
})

// R-068: the console shell. Collapsible sidebar (desktop), drawer (phone), ⌘K and axe on the home page.
test('console sidebar collapses, the choice survives a reload and navigation still works', async ({ page }) => {
  test.skip(test.info().project.name !== 'desktop', 'desktop sidebar')
  const admin = uniq('admin')
  createAdminCli(admin)
  await consoleLogin(page, admin)
  const toggle = page.getByTestId('nav-toggle')
  const sidebar = page.locator('#console-sidebar')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  expect((await sidebar.boundingBox())!.width).toBeGreaterThan(200)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBeLessThan(80)
  await page.reload()
  await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false')
  await page.locator('#nav-exams').click()
  await expect(page).toHaveURL(/\/exams$/)
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Exams')
  expect(await noHorizontalScroll(page)).toBe(true)
  await page.getByTestId('nav-toggle').click()
  await expect(page.getByRole('heading', { name: 'Administration', level: 2 })).toBeVisible()
  await expect(page.getByTestId('home-attention')).toHaveCount(0)
  await page.locator('#nav-home').click()
  await expect(page.getByTestId('home-attention')).toBeVisible()
  expect(await critical(page)).toEqual([])
  // ⌘K opens from the keyboard and Escape returns focus to the page's trigger.
  await page.getByTestId('open-command').focus()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('command-input')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('open-command')).toBeFocused()
})

test('console drawer opens on a phone, navigates and closes', async ({ page }) => {
  test.skip(test.info().project.name !== 'mobile-360', 'phone drawer')
  const admin = uniq('admin')
  createAdminCli(admin)
  await consoleLogin(page, admin)
  await expect(page.locator('#console-sidebar')).toBeHidden()
  const menu = page.locator('#open-menu')
  expect((await menu.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await menu.click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.getByRole('heading', { name: 'Operations', level: 2 })).toBeVisible()
  await drawer.locator('#drawer-nav-exams').click()
  await expect(drawer).toBeHidden()
  await expect(page).toHaveURL(/\/exams$/)
  expect(await noHorizontalScroll(page)).toBe(true)
  await expect(menu).toBeFocused()
})

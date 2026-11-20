import { expect, test, type Page } from '@playwright/test'
import {
  CANDIDATE,
  CONSOLE,
  consoleLogin,
  createAdminCli,
  publishExam,
  resetRateLimits,
  signUpCandidate,
  staffApi,
  uniq,
} from '../utils'

// R-070: keyboard operation and reduced motion on the redesigned screens. Run on the desktop project only: these tests
// resize the window themselves (the drawer needs < 1024 px) and a phone profile has no keyboard.

type Stop = { label: string; shown: boolean; ring: boolean; inside: boolean }

/** What has focus right now: a stable label, whether it is on screen and whether it draws a focus outline. */
const focusStop = (page: Page, within?: string): Promise<Stop | null> =>
  page.evaluate((scope) => {
    const el = document.activeElement as HTMLElement | null
    if (!el || el === document.body) return null
    const cs = getComputedStyle(el)
    const r = el.getBoundingClientRect()
    return {
      label: el.dataset.testid ?? (el.id || el.getAttribute('aria-label') || el.tagName.toLowerCase()),
      shown: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight,
      ring: cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0 && cs.outlineColor !== 'rgba(0, 0, 0, 0)',
      inside: scope ? !!el.closest(scope) : true,
    }
  }, within)

/** Presses Tab until `label` has focus, inside `within` when given (at most `max` presses) and returns every stop on the way, target included. */
async function tabTo(page: Page, label: string, max = 40, within?: string): Promise<Stop[]> {
  const stops: Stop[] = []
  for (let i = 0; i < max; i++) {
    await page.keyboard.press('Tab')
    const s = await focusStop(page, within)
    if (s) stops.push(s)
    if (s?.label === label && s.inside) return stops
  }
  throw new Error(`Tab never reached "${label}"; stops: ${stops.map((s) => s.label).join(' > ')}`)
}

/** Every stop must be on screen and draw a visible focus outline (WCAG 2.4.7 / 2.4.11). */
const expectUsable = (stops: Stop[], where: string) => {
  expect(stops.length, where).toBeGreaterThan(0)
  for (const s of stops) {
    expect(s.shown, `${where}: "${s.label}" is on screen`).toBe(true)
    expect(s.ring, `${where}: "${s.label}" shows a focus outline`).toBe(true)
  }
}

/** Longest CSS animation / transition duration (ms) in use on the page, plus any running animation above 1 ms. */
async function motion(page: Page) {
  return page.evaluate(() => {
    const ms = (v: string) =>
      v.split(',').map((x) => (x.trim().endsWith('ms') ? parseFloat(x) : parseFloat(x) * 1000)) as number[]
    const over: string[] = []
    for (const el of Array.from(document.querySelectorAll('*'))) {
      for (const pseudo of [null, '::before', '::after']) {
        const cs = getComputedStyle(el, pseudo)
        const longest = Math.max(
          ...(cs.animationName === 'none' ? [0] : ms(cs.animationDuration)),
          ...(cs.transitionProperty === 'none' ? [0] : ms(cs.transitionDuration)),
        )
        if (longest > 1)
          over.push(`${el.tagName.toLowerCase()}${pseudo ?? ''}.${String(el.className).slice(0, 40)} ${longest}ms`)
      }
    }
    const running = document
      .getAnimations()
      .filter((a) => Number(a.effect?.getComputedTiming().duration) > 1)
      .map((a) => `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'animation'}`)
    return { over: over.slice(0, 5), running }
  })
}
const expectCalm = async (page: Page, where: string) => {
  const m = await motion(page)
  expect(m.over, `${where}: durations over 1 ms`).toEqual([])
  expect(m.running, `${where}: running animations over 1 ms`).toEqual([])
}

const duplicateIds = (page: Page) =>
  page.evaluate(() => {
    const seen = new Map<string, number>()
    for (const el of Array.from(document.querySelectorAll('[id]'))) seen.set(el.id, (seen.get(el.id) ?? 0) + 1)
    return [...seen].filter(([, n]) => n > 1).map(([id]) => id)
  })

test.describe('keyboard and reduced motion', () => {
  test.beforeEach(({ browserName }, info) =>
    test.skip(
      browserName !== 'chromium' || info.project.name !== 'desktop',
      'sets its own viewports; needs a keyboard',
    ),
  )

  test('sign-up: tab order, visible focus and Enter-driven steps, with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.goto(`${CANDIDATE}/signup`)
    await page.getByTestId('su-name').waitFor()
    await expectCalm(page, 'sign-up step 1')

    // Step 1: name > email > phone > password > Next.
    const s1 = await tabTo(page, 'su-name')
    expectUsable(s1, 'sign-up step 1 (to the first field)')
    await page.getByTestId('su-name').fill('Rahima Khatun')
    const order1 = ['su-email', 'su-phone', 'su-password', 'su-next']
    const stops1: Stop[] = []
    for (const id of order1) stops1.push(...(await tabTo(page, id, 3)))
    expect(stops1.map((s) => s.label)).toEqual(order1)
    expectUsable(stops1, 'sign-up step 1')
    // Required fields block Next and say so; filling them lets Enter on Next move on.
    await page.getByTestId('su-email').fill('rahima@e2e.test')
    await page.getByTestId('su-phone').fill('01712345678')
    await page.getByTestId('su-password').fill('e2e-Correct-horse-staple-42')
    await page.getByTestId('su-next').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('su-ssc')).toBeVisible()
    // The step heading takes focus so a screen reader announces the new step.
    await expect(page.getByTestId('su-step')).toBeFocused()
    await expectCalm(page, 'sign-up step 2')

    // Step 2: SSC > HSC > group > Back > Next.
    await page.getByTestId('su-ssc').fill('5')
    await page.getByTestId('su-hsc').fill('4.83')
    const stops2: Stop[] = []
    await page.getByTestId('su-ssc').focus()
    for (const id of ['su-hsc', 'su-group', 'su-back', 'su-next']) stops2.push(...(await tabTo(page, id, 3)))
    expect(stops2.map((s) => s.label)).toEqual(['su-hsc', 'su-group', 'su-back', 'su-next'])
    expectUsable(stops2, 'sign-up step 2')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('su-program')).toBeVisible()
    await expect(page.getByTestId('su-step')).toBeFocused()
    await expectCalm(page, 'sign-up step 3')

    // Step 3: program ... Back > Create account, and Back with the keyboard returns to step 2.
    await page.getByTestId('su-program').focus()
    const stops3 = await tabTo(page, 'su-submit', 8)
    expectUsable(stops3, 'sign-up step 3')
    expect(stops3.map((s) => s.label)).toContain('su-back')
    await page.getByTestId('su-back').focus()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('su-ssc')).toBeVisible()
  })

  test('candidate dashboard: keyboard reaches the exam card, with reduced motion', async ({ page }) => {
    const admin = uniq('admin')
    createAdminCli(admin)
    const { api, token } = await staffApi(admin)
    const { examId } = await publishExam(api, token)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await signUpCandidate(page)
    await page.getByTestId(`exam-${examId}`).waitFor()
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const card = `[data-testid="exam-${examId}"]`
    const stops = await tabTo(page, 'slot-select', 60, card)
    expectUsable(stops, 'dashboard')
    await expectCalm(page, 'dashboard')
    // The choice is made and confirmed without a pointer: ArrowDown picks the first slot, and Tab then lands on Register.
    await page.keyboard.press('ArrowDown')
    await expect(page.locator(card).getByTestId('register-slot')).toBeEnabled()
    const toRegister = await tabTo(page, 'register-slot', 3, card)
    expectUsable(toRegister, 'dashboard slot select > Register')
  })

  test('console shell: sidebar toggle, nav links, breadcrumbs, command palette and drawer by keyboard', async ({
    page,
  }) => {
    const admin = uniq('admin')
    createAdminCli(admin)
    await page.emulateMedia({ reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 1280, height: 900 })
    await consoleLogin(page, admin)
    await expectCalm(page, 'console home')

    // Sidebar toggle first in the tab order, then the nav links in document order; all outlined.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    const toToggle = await tabTo(page, 'nav-toggle', 6)
    expectUsable(toToggle, 'console sidebar toggle')
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'false')
    await expectCalm(page, 'collapsed sidebar')
    const links = await tabTo(page, 'nav-health', 20)
    expectUsable(links, 'console nav links')
    expect(links.map((s) => s.label).slice(0, 3)).toEqual(['nav-home', 'nav-questions', 'nav-reviews'])
    await page.getByTestId('nav-toggle').click()
    await expect(page.getByTestId('nav-toggle')).toHaveAttribute('aria-expanded', 'true')

    // Breadcrumbs: Home and Questions are links, the last item is the page and not focusable.
    resetRateLimits()
    await page.goto(`${CONSOLE}/questions/new`)
    const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' })
    await expect(crumbs).toBeVisible()
    await expect(crumbs.locator('[aria-current="page"]')).toHaveText('New question')
    await expect(crumbs.locator('a')).toHaveCount(2)
    await crumbs.getByRole('link', { name: 'Questions' }).focus()
    expectUsable([(await focusStop(page))!], 'breadcrumb link')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/questions$/)

    // Command palette: Ctrl+K opens it with the input focused; Escape returns focus to where it was.
    await page.getByTestId('open-command').focus()
    await page.keyboard.press('Control+K')
    await expect(page.getByTestId('command-input')).toBeFocused()
    await expectCalm(page, 'command palette')
    await page.keyboard.press('Escape')
    await expect(page.getByTestId('open-command')).toBeFocused()

    // Drawer (below lg): opens from the keyboard, traps focus, closes with Escape and gives focus back; ids stay unique.
    await page.setViewportSize({ width: 360, height: 760 })
    await page.locator('#open-menu').focus()
    expectUsable([(await focusStop(page))!], 'drawer button')
    await page.keyboard.press('Enter')
    const drawer = page.getByRole('dialog')
    await expect(drawer).toBeVisible()
    await expectCalm(page, 'drawer')
    expect(await duplicateIds(page), 'duplicate ids with the drawer open').toEqual([])
    const trapped: Stop[] = []
    for (let i = 0; i < 20; i++) {
      await page.keyboard.press('Tab')
      const s = await focusStop(page, '[role="dialog"]')
      expect(s, 'focus stays on an element').not.toBeNull()
      trapped.push(s!)
    }
    expect(
      trapped.every((s) => s.inside),
      'focus never leaves the open drawer',
    ).toBe(true)
    expectUsable(trapped, 'drawer')
    await page.keyboard.press('Escape')
    await expect(drawer).toBeHidden()
    await expect(page.locator('#open-menu')).toBeFocused()
  })

  test('public pages draw no animation longer than 1 ms with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    for (const path of ['/', '/login', '/forgot']) {
      await page.goto(`${CANDIDATE}${path}`)
      await page.locator('main').waitFor()
      await page.mouse.move(200, 200)
      await page.mouse.wheel(0, 600)
      await expectCalm(page, `candidate ${path}`)
    }
    // A route change runs a view transition: its pseudo-element animations must be off as well.
    await page.goto(`${CANDIDATE}/login`)
    await page.getByTestId('login-email').waitFor()
    await page.locator('#link-signup').click()
    await expect(page).toHaveURL(/\/signup$/)
    await expectCalm(page, 'candidate after a link navigation')
  })

  // R-070: a console link click starts a view transition whose pseudo-element animations are not in the DOM tree. Sample
  // document.getAnimations() on every frame for 800 ms starting before the click, so none can slip between two checks.
  test('console link navigation runs no animation under reduced motion (with a positive control)', async ({ page }) => {
    const admin = uniq('admin')
    createAdminCli(admin)
    await page.setViewportSize({ width: 1280, height: 900 })
    await consoleLogin(page, admin)
    const animationsAfterClick = async (selector: string) => {
      const sampling = page.evaluate(
        () =>
          new Promise<string[]>((resolve) => {
            const seen = new Set<string>()
            const t0 = performance.now()
            const tick = () => {
              for (const a of document.getAnimations())
                if (Number(a.effect?.getComputedTiming().duration) > 1)
                  seen.add((a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? 'animation')
              if (performance.now() - t0 < 800) requestAnimationFrame(tick)
              else resolve([...seen])
            }
            tick()
          }),
      )
      await page.locator(selector).click()
      return sampling
    }
    await page.emulateMedia({ reducedMotion: 'reduce' })
    expect(await animationsAfterClick('#nav-exams'), 'reduced motion: animations after the link click').toEqual([])
    await expect(page).toHaveURL(/\/exams$/)
    // Control: the same click without the preference does animate, so the sampler is not blind.
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const control = await animationsAfterClick('#nav-home')
    expect(control.join(' '), 'control: the route view transition is sampled').toMatch(/vt-(in|out)/)
  })
})

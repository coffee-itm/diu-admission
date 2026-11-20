import { mkdirSync, writeFileSync } from 'node:fs'
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import {
  authHeaders,
  CANDIDATE,
  CONSOLE,
  consoleLogin,
  createAdminCli,
  endSlotAndDueRelease,
  openSlotNow,
  publishExam,
  resetRateLimits,
  signUpCandidate,
  sql,
  staffApi,
  uniq,
} from '../utils'

/**
 * Responsive + accessibility audit (R-066, R-070). Signs in as a fresh candidate and a fresh admin (created through the real CLI / UI, as the
 * E2E suite does: the seed creates no loginable users, only disabled hashes and synthetic load-test rows), visits every candidate and console screen at eight widths in light
 * and dark, and records horizontal overflow, console errors and failed requests.
 * Writes docs/design/audit/report.md + results.json (committed) and screenshots (git-ignored).
 * R-070: at the AUDIT_A11Y_WIDTHS (default 360 and 1280) every visit is also scanned with axe (WCAG 2.0/2.1/2.2 A and
 * AA tags) and for duplicate ids; the drawer and the command palette are scanned open. Writes docs/design/audit/a11y.md.
 * Against the Docker stack the production auth rate limit answers the audit's own volume (`POST /auth/refresh 429`):
 * run with E2E_RESET_RATE_LIMITS=1 so every visit starts from empty counters (as the specs do).
 *
 * Run `pnpm exec prettier --write docs/design` afterwards (the repo checks formatting).
 * Env: AUDIT_WIDTHS=360,768  AUDIT_THEMES=light  AUDIT_SHOTS=0  AUDIT_A11Y_WIDTHS=360,1280  to narrow or skip screenshots.
 */
const WIDTHS = (process.env.AUDIT_WIDTHS ?? '360,390,430,768,1024,1280,1440,1920').split(',').map(Number)
const THEMES = (process.env.AUDIT_THEMES ?? 'light,dark').split(',') as Array<'light' | 'dark'>
const A11Y_WIDTHS = (process.env.AUDIT_A11Y_WIDTHS ?? '360,1280').split(',').filter(Boolean).map(Number)
const SHOTS = process.env.AUDIT_SHOTS !== '0'
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g
const OUT = new URL('../../docs/design/audit/', import.meta.url)
const slug = (s: string) => (s === '/' ? 'home' : s.replace(/^\//, '').replace(/[^\w-]+/g, '_'))

const CANDIDATE_PUBLIC = ['/', '/login', '/signup', '/verify', '/forgot', '/reset']
const CANDIDATE_AUTHED = ['/dashboard', '/submitted', '/result']
const CONSOLE_PUBLIC = ['/login', '/accept-invite']
const CONSOLE_ROUTES = [
  '/',
  '/questions',
  '/questions/new',
  '/reviews',
  '/exams',
  '/exams/new',
  '/live',
  '/integrity',
  '/results',
  '/analytics',
  '/ask',
  '/users',
  '/org',
  '/settings',
  '/audit',
  '/health',
  '/gallery',
]

type Row = {
  app: 'candidate' | 'console'
  theme: string
  width: number
  route: string
  finalPath: string
  themeApplied: string | null
  overflowPx: number
  offenders: string[]
  errors: string[]
  failed: string[]
}
const rows: Row[] = []

type Finding = { id: string; impact: string; help: string; count: number; nodes: string[] }
type A11yRow = {
  app: Row['app']
  theme: string
  width: number
  route: string
  findings: Finding[]
  incomplete: Array<{ id: string; why: string[] }>
  duplicateIds: string[]
  restingOnly: string[]
}
const a11yRows: A11yRow[] = []
// Rule ids axe evaluated (passed, violated or needs-review) and the ones that were inapplicable everywhere.
const appliedRules = new Set<string>()
const inapplicableRules = new Set<string>()

/** Collects console errors / page errors / failed or 4xx-5xx requests between `reset()` calls. */
function watch(page: Page) {
  let errors: string[] = []
  let failed: string[] = []
  // "Failed to load resource" console lines carry no URL; the response / requestfailed handlers below record them with one.
  page.on(
    'console',
    (m) => m.type() === 'error' && !/^Failed to load resource/.test(m.text()) && errors.push(m.text().slice(0, 200)),
  )
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message.slice(0, 200)}`))
  page.on('requestfailed', (r) => {
    const why = r.failure()?.errorText ?? ''
    if (!/ERR_ABORTED/.test(why)) failed.push(`${r.method()} ${new URL(r.url()).pathname} ${why}`)
  })
  page.on('response', (r) => {
    const u = new URL(r.url())
    // Expected by design: the 401 of a signed-out silent refresh, and the 404 of "no result released yet".
    const expected =
      (r.status() === 401 && u.pathname.endsWith('/auth/refresh')) ||
      (r.status() === 404 && u.pathname.endsWith('/candidate/result'))
    if (r.status() >= 400 && !expected) failed.push(`${r.request().method()} ${u.pathname} ${r.status()}`)
  })
  return {
    take() {
      const out = { errors, failed }
      errors = []
      failed = []
      return out
    },
  }
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth
    const offenders: string[] = []
    for (const el of Array.from(document.body.querySelectorAll('*'))) {
      const r = el.getBoundingClientRect()
      if (r.width > 0 && r.right > vw + 1 && offenders.length < 3) {
        const cls = typeof el.className === 'string' ? el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''
        offenders.push(`${el.tagName.toLowerCase()}${cls ? '.' + cls : ''} (right ${Math.round(r.right)} > ${vw})`)
      }
    }
    return {
      overflowPx: Math.max(0, document.documentElement.scrollWidth - vw),
      offenders,
      theme: document.documentElement.dataset.theme ?? null,
    }
  })
}

/** Lets finite enter animations (fades, slides) finish: axe reads colours mid-fade otherwise. */
const settle = (page: Page) =>
  page.evaluate(() =>
    Promise.race([
      Promise.all(
        document
          .getAnimations()
          .filter((a) => Number.isFinite(Number(a.effect?.getComputedTiming().endTime)))
          .map((a) => a.finished.catch(() => undefined)),
      ),
      new Promise((r) => setTimeout(r, 2500)),
    ]),
  )

const analyse = async (page: Page) => {
  await page.waitForTimeout(250)
  await settle(page)
  return new AxeBuilder({ page }).withTags(AXE_TAGS).analyze()
}

/**
 * axe + a duplicate-id check (in axe-core 4.14.1 `duplicate-id` and `duplicate-id-active` are deprecated and off; only
 * `duplicate-id-aria` runs). A colour-contrast flag is
 * re-checked in the resting state (`prefers-reduced-motion: reduce`: entrance fades and scroll reveals are done, no
 * transparent header over the hero photo): axe reads the colour of text that is mid-fade or sits on an image it cannot
 * see. Flags that vanish there are listed separately as `restingOnly` and need a human look, they are not counted.
 */
async function scan(page: Page, app: Row['app'], theme: string, width: number, route: string) {
  let res = await analyse(page)
  let restingOnly: string[] = []
  if (res.violations.some((v) => v.id === 'color-contrast')) {
    await page.emulateMedia({ reducedMotion: 'reduce' })
    const rest = await analyse(page)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const still = new Set(
      rest.violations.filter((v) => v.id === 'color-contrast').flatMap((v) => v.nodes.map((n) => n.target.join(' '))),
    )
    const keep = (t: string) => still.has(t)
    restingOnly = res.violations
      .filter((v) => v.id === 'color-contrast')
      .flatMap((v) => v.nodes.map((n) => n.target.join(' ')))
      .filter((t) => !keep(t))
    res = {
      ...res,
      violations: res.violations
        .map((v) => (v.id === 'color-contrast' ? { ...v, nodes: v.nodes.filter((n) => keep(n.target.join(' '))) } : v))
        .filter((v) => v.nodes.length),
    }
  }
  for (const r of [...res.passes, ...res.violations, ...res.incomplete]) appliedRules.add(r.id)
  for (const r of res.inapplicable) inapplicableRules.add(r.id)
  const duplicateIds = await page.evaluate(() => {
    const seen = new Map<string, number>()
    for (const el of Array.from(document.querySelectorAll('[id]'))) seen.set(el.id, (seen.get(el.id) ?? 0) + 1)
    return [...seen].filter(([, n]) => n > 1).map(([id, n]) => `#${id} x${n}`)
  })
  a11yRows.push({
    app,
    theme,
    width,
    route,
    findings: res.violations.map((v) => ({
      id: v.id,
      impact: v.impact ?? 'minor',
      help: v.help,
      count: v.nodes.length,
      nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ').slice(0, 160)),
    })),
    incomplete: res.incomplete.map((v) => ({
      id: v.id,
      why: [...new Set(v.nodes.flatMap((n) => n.any.map((a) => String(a.data?.messageKey ?? a.id))))],
    })),
    duplicateIds,
    restingOnly,
  })
}

async function sweep(
  app: Row['app'],
  base: string,
  page: Page,
  theme: string,
  routes: string[],
  w: ReturnType<typeof watch>,
) {
  for (const route of routes) {
    console.log(`audit: ${app} ${theme} ${route.replace(UUID, ':id')}`)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      w.take()
      resetRateLimits()
      await page.goto(`${base}${route}`).catch(() => undefined)
      await page
        .locator('main')
        .first()
        .waitFor({ timeout: 8000 })
        .catch(() => undefined)
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
      const m = await measure(page)
      const label = route.replace(UUID, ':id')
      if (A11Y_WIDTHS.includes(width)) await scan(page, app, theme, width, label)
      if (SHOTS) {
        const dir = new URL(`screenshots/${app}/${theme}/${width}/`, OUT)
        mkdirSync(dir, { recursive: true })
        await page.screenshot({ path: new URL(`${slug(label)}.png`, dir).pathname, fullPage: true }).catch(() => {})
      }
      const seen = w.take()
      rows.push({
        app,
        theme,
        width,
        route: label,
        finalPath: (new URL(page.url()).pathname.replace(new URL(base).pathname.replace(/\/$/, ''), '') || '/').replace(
          UUID,
          ':id',
        ),
        themeApplied: m.theme,
        overflowPx: m.overflowPx,
        offenders: m.offenders,
        errors: seen.errors,
        failed: seen.failed,
      })
    }
  }
}

const newContext = async (
  browser: import('@playwright/test').Browser,
  theme: 'light' | 'dark',
): Promise<BrowserContext> => {
  const ctx = await browser.newContext({ colorScheme: theme, viewport: { width: 1280, height: 900 } })
  await ctx.addInitScript((t) => localStorage.setItem('diu.theme', t), theme)
  return ctx
}

function writeA11yReport() {
  if (!a11yRows.length) return
  const sev = (r: A11yRow, impacts: string[]) => r.findings.filter((f) => impacts.includes(f.impact))
  const worst = a11yRows.flatMap((r) => sev(r, ['serious', 'critical']).map((f) => ({ r, f })))
  const dup = a11yRows.filter((r) => r.duplicateIds.length)
  const resting = a11yRows.filter((r) => r.restingOnly.length)
  const minor = new Map<string, { impact: string; help: string; visits: number; nodes: number }>()
  for (const r of a11yRows)
    for (const f of sev(r, ['moderate', 'minor'])) {
      const m = minor.get(f.id) ?? { impact: f.impact, help: f.help, visits: 0, nodes: 0 }
      m.visits++
      m.nodes += f.count
      minor.set(f.id, m)
    }
  const incomplete = new Map<string, { scans: number; routes: Set<string>; why: Set<string> }>()
  for (const r of a11yRows)
    for (const i of r.incomplete) {
      const m = incomplete.get(i.id) ?? { scans: 0, routes: new Set<string>(), why: new Set<string>() }
      m.scans++
      m.routes.add(`${r.app} ${r.route}`)
      i.why.forEach((w) => m.why.add(w))
      incomplete.set(i.id, m)
    }
  const overlays = new Set(a11yRows.filter((r) => r.route.endsWith('open)')).map((r) => r.route)).size
  const routes = (app: Row['app']) => new Set(a11yRows.filter((r) => r.app === app).map((r) => r.route)).size
  const cell = (x: string) => x.replace(/\|/g, '\\|')
  const out: string[] = [
    '# Accessibility audit (axe)',
    '',
    `Generated ${new Date().toISOString().slice(0, 10)} by \`pnpm --filter @diu/e2e audit:responsive\` (R-070). axe-core via @axe-core/playwright, tags ${AXE_TAGS.join(', ')} (WCAG 2.0, 2.1 and 2.2, levels A and AA). Widths: ${A11Y_WIDTHS.join(', ')}. Themes: ${THEMES.join(', ')}. Finite enter animations are allowed to finish before each scan.`,
    '',
    `- Scans: **${a11yRows.length}** (${routes('candidate')} candidate screens and ${routes('console') - overlays} console screens at ${A11Y_WIDTHS.length} widths x ${THEMES.length} themes, plus ${overlays} overlays scanned open: the drawer on a phone, the command palette on a desktop)`,
    `- Serious or critical violations: **${worst.length}**`,
    `- Moderate or minor violations (rule ids): **${minor.size}**`,
    `- Duplicate element ids on a page: **${dup.length}** scans`,
    `- Contrast flags that vanish in the resting state (not counted): **${resting.length}** scans`,
    `- Rules evaluated: **${appliedRules.size}**; \`target-size\` (WCAG 2.5.8) evaluated: **${appliedRules.has('target-size') ? 'yes' : 'no'}**; \`color-contrast\` evaluated: **${appliedRules.has('color-contrast') ? 'yes' : 'no'}**`,
    '',
    '## Serious and critical violations',
    '',
    worst.length
      ? '| App | Route | Theme | Width | Rule | Impact | Nodes | Selectors |\n| :-- | :-- | :-- | --: | :-- | :-- | --: | :-- |'
      : 'None.',
    ...worst.map(
      ({ r, f }) =>
        `| ${r.app} | \`${r.route}\` | ${r.theme} | ${r.width} | \`${f.id}\` | ${f.impact} | ${f.count} | ${f.nodes.map((n) => `\`${cell(n)}\``).join('<br>')} |`,
    ),
    '',
    '## Moderate and minor violations',
    '',
    minor.size ? '| Rule | Impact | Scans | Nodes | Description |\n| :-- | :-- | --: | --: | :-- |' : 'None.',
    ...[...minor].map(([id, m]) => `| \`${id}\` | ${m.impact} | ${m.visits} | ${m.nodes} | ${cell(m.help)} |`),
    '',
    '## Duplicate ids',
    '',
    dup.length ? '| App | Route | Theme | Width | Ids |\n| :-- | :-- | :-- | --: | :-- |' : 'None.',
    ...dup.map((r) => `| ${r.app} | \`${r.route}\` | ${r.theme} | ${r.width} | ${r.duplicateIds.join(', ')} |`),
    '',
    '## Contrast flags that disappear in the resting state',
    '',
    'axe flagged these while an entrance animation or scroll reveal was in progress, or for text over a photo it cannot see (the landing header sits transparent on the hero image until the page scrolls). With `prefers-reduced-motion: reduce` the same nodes pass. They are not counted above and need a manual look.',
    '',
    resting.length
      ? '| App | Route | Theme | Width | Nodes | Selectors |\n| :-- | :-- | :-- | --: | --: | :-- |'
      : 'None.',
    ...resting.map(
      (r) =>
        `| ${r.app} | \`${r.route}\` | ${r.theme} | ${r.width} | ${r.restingOnly.length} | ${r.restingOnly
          .slice(0, 3)
          .map((n) => `\`${cell(n)}\``)
          .join('<br>')} |`,
    ),
    '',
    '## Needs review (axe "incomplete")',
    '',
    'axe could not decide these automatically (for example text over a gradient or an image). Listed so they are not mistaken for passes.',
    '',
    incomplete.size ? '| Rule | Scans | Why axe could not decide | Screens |\n| :-- | --: | :-- | :-- |' : 'None.',
    ...[...incomplete].map(
      ([id, m]) =>
        `| \`${id}\` | ${m.scans} | ${[...m.why].map((w) => `\`${w}\``).join(', ')} | ${[...m.routes].map((x) => `\`${x}\``).join('<br>')} |`,
    ),
    '',
    '## Rules that never applied',
    '',
    [...inapplicableRules]
      .filter((id) => !appliedRules.has(id))
      .sort()
      .map((id) => `\`${id}\``)
      .join(', ') || 'None.',
    '',
  ]
  writeFileSync(new URL('a11y.md', OUT), out.join('\n'))
}

test('capture candidate and console screens at eight widths', async ({ browser }) => {
  const admin = uniq('admin')
  createAdminCli(admin)

  for (const theme of THEMES) {
    // One exam per theme: its release is executed below (populated /result), so it cannot be reused for the next candidate.
    const { api, token } = await staffApi(admin)
    const { examId, slotId } = await publishExam(api, token, `Audit exam ${theme} ${Date.now()}`)
    // Candidate: public pages signed out, then sign up, register, stop at the pre-check.
    const cctx = await newContext(browser, theme)
    const cp = await cctx.newPage()
    const cw = watch(cp)
    await sweep('candidate', CANDIDATE, cp, theme, CANDIDATE_PUBLIC, cw)
    await signUpCandidate(cp)
    await cp.setViewportSize({ width: 1280, height: 900 })
    await sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${slotId}`
    await cp.reload()
    const card = cp.getByTestId(`exam-${examId}`)
    await card.getByTestId('slot-select').selectOption(slotId)
    await card.getByTestId('register-slot').click()
    await expect(card.getByText('Registered', { exact: true })).toBeVisible()
    await openSlotNow(slotId)
    await cp.reload()
    await sweep('candidate', CANDIDATE, cp, theme, CANDIDATE_AUTHED.slice(0, 1), cw)
    await cp.getByTestId(`exam-${examId}`).getByTestId('start-exam').click()
    await cp.getByTestId('declaration').waitFor()
    const precheck = new URL(cp.url()).pathname
    await sweep('candidate', CANDIDATE, cp, theme, [precheck, ...CANDIDATE_AUTHED.slice(1)], cw)

    // The exam screen last (it leaves a live session): begin at 360 px, then only resize, never reload.
    resetRateLimits()
    await cp.goto(`${CANDIDATE}${precheck}`)
    await cp.setViewportSize({ width: 360, height: 900 })
    await cp.getByTestId('declaration').check()
    await cp.getByTestId('begin-exam').click()
    await expect(cp.getByTestId('q-stem')).toBeVisible()
    cw.take()
    for (const width of WIDTHS) {
      // A fullscreen window cannot be resized: leave fullscreen first.
      await cp.evaluate(() => document.fullscreenElement && document.exitFullscreen())
      await cp.setViewportSize({ width, height: 900 })
      await expect(cp.getByTestId('exam-screen')).toBeVisible()
      const m = await measure(cp)
      if (A11Y_WIDTHS.includes(width)) await scan(cp, 'candidate', theme, width, '/exam/:id')
      const seen = cw.take()
      rows.push({
        app: 'candidate',
        theme,
        width,
        route: '/exam/:id',
        finalPath: '/exam/:id',
        themeApplied: m.theme,
        overflowPx: m.overflowPx,
        offenders: m.offenders,
        errors: seen.errors,
        failed: seen.failed,
      })
    }

    // Populated /submitted and /result: finish the exam, then release the result (as J4 does).
    await cp.evaluate(() => document.fullscreenElement && document.exitFullscreen())
    await cp.setViewportSize({ width: 1280, height: 900 })
    // Leaving fullscreen above raised proctor warnings and the fullscreen guard; clear both so the exam can be answered.
    const ack = cp.getByTestId('warning-ack')
    const back = cp.locator('#reenter-fullscreen')
    for (let i = 0; i < 12; i++) {
      if (await ack.isVisible()) await ack.click({ timeout: 5000 })
      else if (await back.isVisible()) await back.click({ timeout: 5000 })
      else break
      await cp.waitForTimeout(500)
    }
    const step = { timeout: 10_000 }
    for (let i = 0; i < 5; i++) {
      await cp.getByTestId('option-0').click(step)
      if (i < 4) await cp.getByTestId('next').click(step)
    }
    await cp.getByTestId('finish').click(step)
    await cp.getByTestId('submit-confirm').click(step)
    await expect(cp.getByTestId('submitted')).toBeVisible()
    await sweep('candidate', CANDIDATE, cp, theme, [`/submitted?exam=${examId}`], cw)
    await endSlotAndDueRelease(examId)
    const released = await api.post(`/v1/exams/${examId}/release/execute`, {
      headers: { ...authHeaders(token), 'idempotency-key': `audit-${examId}` },
      data: {},
    })
    expect(released.ok(), await released.text()).toBeTruthy()
    await cp.goto(`${CANDIDATE}/result?exam=${examId}`)
    await expect(cp.getByTestId('result-percentage')).toHaveText(/\d+\.\d{2}%/)
    await sweep('candidate', CANDIDATE, cp, theme, [`/result?exam=${examId}`], cw)
    await expect(cp.getByTestId('result-percentage')).toBeVisible() // still the populated state at the last width
    await cctx.close()

    // Console: one admin session per theme (same TOTP secret, remembered by utils). The two signed-out pages first.
    const kctx = await newContext(browser, theme)
    const kp = await kctx.newPage()
    const kw = watch(kp)
    await sweep('console', CONSOLE, kp, theme, CONSOLE_PUBLIC, kw)
    await consoleLogin(kp, admin)
    const [question] = await sql`select id from app.questions limit 1`
    const [session] = await sql`select id from app.sessions where exam_id = ${examId} limit 1`
    const detail = [
      ...(question ? [`/questions/${question.id}`, `/questions/${question.id}/edit`] : []),
      `/exams/${examId}`,
      `/exams/${examId}/edit`,
      ...(session ? [`/integrity/${session.id}`] : []),
    ]
    await sweep('console', CONSOLE, kp, theme, [...CONSOLE_ROUTES, ...detail], kw)

    // Overlays: the drawer on a phone and the command palette on a desktop, scanned while open.
    for (const width of A11Y_WIDTHS) {
      await kp.setViewportSize({ width, height: 900 })
      resetRateLimits()
      await kp.goto(`${CONSOLE}/`)
      await kp.locator('main').first().waitFor()
      await kp.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
      if (width < 1024) {
        await kp.locator('#open-menu').click()
        await kp.getByRole('dialog').waitFor()
        await scan(kp, 'console', theme, width, '/ (drawer open)')
        await kp.keyboard.press('Escape')
      } else {
        await kp.getByTestId('open-command').click()
        await kp.getByTestId('command-input').waitFor()
        await scan(kp, 'console', theme, width, '/ (command palette open)')
        await kp.keyboard.press('Escape')
      }
    }
    await kctx.close()
  }

  // Report.
  mkdirSync(OUT, { recursive: true })
  writeFileSync(new URL('results.json', OUT), JSON.stringify(rows, null, 2) + '\n')
  const bad = rows.filter((r) => r.overflowPx > 1)
  const noisy = rows.filter((r) => r.errors.length || r.failed.length)
  const redirected = [
    ...new Set(
      rows
        .filter((r) => r.finalPath !== r.route.split('?')[0])
        .map((r) => `- ${r.app} \`${r.route}\` ended on \`${r.finalPath}\``),
    ),
  ]
  const lines: string[] = [
    '# Responsive audit',
    '',
    `Generated ${new Date().toISOString().slice(0, 10)} by \`pnpm --filter @diu/e2e audit:responsive\` (R-066, R-070; Docker stack runs use E2E_RESET_RATE_LIMITS=1). Widths: ${WIDTHS.join(', ')}. Themes: ${THEMES.join(', ')}. Screenshots are not committed (\`docs/design/audit/screenshots/\`, git-ignored).`,
    '',
    `- Screens x widths x themes visited: **${rows.length}**`,
    `- With horizontal overflow: **${bad.length}**`,
    `- With console errors or failed requests: **${noisy.length}**`,
    `- Theme not applied as requested: **${rows.filter((r) => r.themeApplied !== r.theme).length}**`,
    '',
    '## Horizontal overflow',
    '',
    bad.length
      ? '| App | Route | Theme | Width | Overflow | Offending elements |\n| :-- | :-- | :-- | --: | --: | :-- |'
      : 'None.',
    ...bad.map(
      (r) =>
        `| ${r.app} | \`${r.route}\` | ${r.theme} | ${r.width} | ${r.overflowPx}px | ${r.offenders.map((o) => `\`${o}\``).join('<br>') || '-'} |`,
    ),
    '',
    '## Console errors and failed requests',
    '',
    noisy.length ? '| App | Route | Theme | Width | What |\n| :-- | :-- | :-- | --: | :-- |' : 'None.',
    ...noisy.map(
      (r) =>
        `| ${r.app} | \`${r.route}\` | ${r.theme} | ${r.width} | ${[...r.errors, ...r.failed].map((e) => e.replace(/\|/g, '\\|')).join('<br>')} |`,
    ),
    '',
    '## Redirected screens',
    '',
    ...(redirected.length ? redirected : ['None.']),
    '',
  ]
  writeFileSync(new URL('report.md', OUT), lines.join('\n'))
  writeA11yReport()
  console.log(
    `audit: ${rows.length} visits, ${bad.length} with overflow, ${noisy.length} with errors -> docs/design/audit/report.md`,
  )
})

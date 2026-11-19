import { mkdirSync, writeFileSync } from 'node:fs'
import { expect, test, type BrowserContext, type Page } from '@playwright/test'
import {
  CANDIDATE,
  CONSOLE,
  consoleLogin,
  createAdminCli,
  openSlotNow,
  publishExam,
  signUpCandidate,
  sql,
  staffApi,
  uniq,
} from '../utils'

/**
 * Responsive audit (R-066). Signs in as a fresh candidate and a fresh admin (created through the real CLI / UI, as the
 * E2E suite does: the seed creates no loginable users, only disabled hashes and synthetic load-test rows), visits every candidate and console screen at eight widths in light
 * and dark, and records horizontal overflow, console errors and failed requests.
 * Writes docs/design/audit/report.md + results.json (committed) and screenshots (git-ignored).
 *
 * Run `pnpm exec prettier --write docs/design` afterwards (the repo checks formatting).
 * Env: AUDIT_WIDTHS=360,768  AUDIT_THEMES=light  AUDIT_SHOTS=0  to narrow or skip screenshots.
 */
const WIDTHS = (process.env.AUDIT_WIDTHS ?? '360,390,430,768,1024,1280,1440,1920').split(',').map(Number)
const THEMES = (process.env.AUDIT_THEMES ?? 'light,dark').split(',') as Array<'light' | 'dark'>
const SHOTS = process.env.AUDIT_SHOTS !== '0'
const OUT = new URL('../../docs/design/audit/', import.meta.url)
const slug = (s: string) => (s === '/' ? 'home' : s.replace(/^\//, '').replace(/[^\w-]+/g, '_'))

const CANDIDATE_PUBLIC = ['/', '/login', '/signup', '/verify', '/forgot', '/reset']
const CANDIDATE_AUTHED = ['/dashboard', '/submitted', '/result']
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

async function sweep(
  app: Row['app'],
  base: string,
  page: Page,
  theme: string,
  routes: string[],
  w: ReturnType<typeof watch>,
) {
  for (const route of routes)
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 900 })
      w.take()
      await page.goto(`${base}${route}`).catch(() => undefined)
      await page
        .locator('main')
        .first()
        .waitFor({ timeout: 8000 })
        .catch(() => undefined)
      await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => undefined)
      const m = await measure(page)
      if (SHOTS) {
        const dir = new URL(`screenshots/${app}/${theme}/${width}/`, OUT)
        mkdirSync(dir, { recursive: true })
        await page.screenshot({ path: new URL(`${slug(route)}.png`, dir).pathname, fullPage: true }).catch(() => {})
      }
      const seen = w.take()
      rows.push({
        app,
        theme,
        width,
        route,
        finalPath: new URL(page.url()).pathname.replace(new URL(base).pathname.replace(/\/$/, ''), '') || '/',
        themeApplied: m.theme,
        overflowPx: m.overflowPx,
        offenders: m.offenders,
        errors: seen.errors,
        failed: seen.failed,
      })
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

test('capture candidate and console screens at eight widths', async ({ browser }) => {
  const admin = uniq('admin')
  createAdminCli(admin)
  const { api, token } = await staffApi(admin)
  const { examId, slotId } = await publishExam(api, token, `Audit exam ${Date.now()}`)

  for (const theme of THEMES) {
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
    await cctx.close()

    // Console: one admin session per theme (same TOTP secret, remembered by utils).
    const kctx = await newContext(browser, theme)
    const kp = await kctx.newPage()
    const kw = watch(kp)
    await consoleLogin(kp, admin)
    await sweep('console', CONSOLE, kp, theme, CONSOLE_ROUTES, kw)
    await kctx.close()
  }

  // Report.
  mkdirSync(OUT, { recursive: true })
  writeFileSync(new URL('results.json', OUT), JSON.stringify(rows, null, 2) + '\n')
  const bad = rows.filter((r) => r.overflowPx > 1)
  const noisy = rows.filter((r) => r.errors.length || r.failed.length)
  const lines: string[] = [
    '# Responsive audit',
    '',
    `Generated ${new Date().toISOString().slice(0, 10)} by \`pnpm --filter @diu/e2e audit:responsive\` (R-066). Widths: ${WIDTHS.join(', ')}. Themes: ${THEMES.join(', ')}. Screenshots are not committed (\`docs/design/audit/screenshots/\`, git-ignored).`,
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
    ...[
      ...new Set(
        rows.filter((r) => r.finalPath !== r.route).map((r) => `- ${r.app} \`${r.route}\` ended on \`${r.finalPath}\``),
      ),
    ],
    '',
  ]
  writeFileSync(new URL('report.md', OUT), lines.join('\n'))
  console.log(
    `audit: ${rows.length} visits, ${bad.length} with overflow, ${noisy.length} with errors -> docs/design/audit/report.md`,
  )
})

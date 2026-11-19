import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { authenticator } from 'otplib'
import postgres from 'postgres'
import { expect, request, type APIRequestContext, type Page } from '@playwright/test'

export const CANDIDATE = process.env.CANDIDATE_URL ?? 'http://localhost:5173'
export const CONSOLE = process.env.CONSOLE_URL ?? 'http://localhost:5174'
/** Maps an emailed console link onto CONSOLE (dev :5174 or the Caddy stack's /console prefix). */
export function consoleLink(link: string) {
  const u = new URL(link)
  const c = new URL(CONSOLE)
  const prefix = c.pathname.replace(/\/$/, '')
  return c.origin + (prefix && u.pathname.startsWith(prefix + '/') ? '' : prefix) + u.pathname + u.search
}
export const MAILPIT = process.env.MAILPIT_URL ?? 'http://localhost:8025'
export const PASSWORD = 'e2e-Correct-horse-staple-42'

const env = Object.fromEntries(
  readFileSync(new URL('../.env', import.meta.url), 'utf8')
    .split('\n')
    .filter((l) => l.includes('=') && !l.startsWith('#'))
    .map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).replace(/^"|"$/g, '')]),
)
export const sql = postgres(process.env.DATABASE_URL ?? env.DATABASE_URL!, { max: 2, onnotice: () => {} })

export const uniq = (p: string) => `${p}.${Date.now().toString(36)}${randomBytes(2).toString('hex')}@e2e.test`

/** Latest 6-digit code mailed to `to` (via Mailpit). */
export async function mailCode(to: string, after = 0): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    const j = (await r.json()) as { messages: Array<{ Subject: string; Created: string }> }
    const m = j.messages.find((x) => Date.parse(x.Created) >= after && /\d{6}/.test(x.Subject))
    if (m) return m.Subject.match(/\d{6}/)![0]
    await new Promise((res) => setTimeout(res, 500))
  }
  throw new Error(`no code mailed to ${to}`)
}
export async function mailLink(to: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const r = await fetch(`${MAILPIT}/api/v1/search?query=${encodeURIComponent(`to:"${to}"`)}`)
    const j = (await r.json()) as { messages: Array<{ ID: string }> }
    if (j.messages[0]) {
      const msg = (await (await fetch(`${MAILPIT}/api/v1/message/${j.messages[0].ID}`)).json()) as { Text: string }
      const link = msg.Text.match(/https?:\/\/\S+accept-invite\?token=[\w-]+/)
      if (link) return link[0]
    }
    await new Promise((res) => setTimeout(res, 500))
  }
  throw new Error(`no invite mailed to ${to}`)
}

/**
 * Opt-in (E2E_RESET_RATE_LIMITS=1) for runs against the production-mode Docker stack, where RATE_LIMIT_MULTIPLIER is
 * ignored and every test request comes from 127.0.0.1: clears only the `diu:rl:*` counters in the local Valkey
 * container before rate-limited steps (register 5/h, login 10/min…). The limits themselves stay untouched.
 */
export function resetRateLimits() {
  if (process.env.E2E_RESET_RATE_LIMITS !== '1') return
  const pw = decodeURIComponent(new URL(env.VALKEY_URL ?? 'redis://:valkey-dev-password@localhost:6379').password)
  const lua = "for _,k in ipairs(redis.call('KEYS', ARGV[1])) do redis.call('DEL', k) end return 1"
  execFileSync(
    'docker',
    [
      'exec',
      process.env.E2E_VALKEY_CONTAINER ?? 'diu_admission-valkey-1',
      'valkey-cli',
      '-a',
      pw,
      '--no-auth-warning',
      'EVAL',
      lua,
      '0',
      'diu:rl:*',
    ],
    { stdio: 'pipe' },
  )
}

/** Creates an admin with the real CLI (F-AUTH-09). */
export function createAdminCli(email: string) {
  execFileSync(
    'pnpm',
    ['--filter', '@diu/api', 'cli', 'create-admin', '--email', email, '--name', 'E2E Admin', '--password', PASSWORD],
    { cwd: new URL('..', import.meta.url).pathname, stdio: 'pipe' },
  )
}

const totpSecrets = new Map<string, string>()

/** API session for a staff member (handles TOTP enrolment), through the console proxy. */
export async function staffApi(email: string): Promise<{ api: APIRequestContext; token: string }> {
  resetRateLimits()
  const api = await request.newContext({ baseURL: CONSOLE, extraHTTPHeaders: { 'x-client': 'console' } })
  const r = await (await api.post('/v1/auth/login', { data: { email, password: PASSWORD } })).json()
  let secret = totpSecrets.get(email)
  if (r.data.status === 'mfa_setup_required') {
    secret = (await (await api.post('/v1/auth/2fa/setup', { data: { mfaToken: r.data.mfaToken } })).json()).data.secret
    totpSecrets.set(email, secret!)
  }
  const v = await (
    await api.post('/v1/auth/2fa/verify', {
      data: { mfaToken: r.data.mfaToken, code: authenticator.generate(secret!) },
    })
  ).json()
  return { api, token: v.data.accessToken }
}
export const rememberSecret = (email: string, secret: string) => totpSecrets.set(email, secret)
export const totp = (email: string) => authenticator.generate(totpSecrets.get(email)!)

/** Console UI login including TOTP (enrolment on first login). */
export async function consoleLogin(page: Page, email: string) {
  resetRateLimits()
  await page.goto(`${CONSOLE}/login`)
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill(PASSWORD)
  await page.getByTestId('login-submit').click()
  const secretEl = page.getByTestId('totp-secret')
  const code = page.getByTestId('mfa-code')
  await code.waitFor()
  if (await secretEl.isVisible()) rememberSecret(email, (await secretEl.textContent())!.trim())
  await code.fill(totp(email))
  await page.getByTestId('mfa-submit').click()
  const cont = page.getByTestId('codes-continue')
  await Promise.race([
    cont
      .waitFor({ timeout: 8000 })
      .then(() => cont.click())
      .catch(() => undefined),
    page.getByTestId('sign-out').waitFor({ timeout: 8000 }),
  ])
  await expect(page.getByTestId('sign-out')).toBeVisible()
}

export const authHeaders = (token: string) => ({ authorization: `Bearer ${token}` })

/** Publishes a small exam (5 questions) with one slot that registration can target; returns ids. */
export async function publishExam(api: APIRequestContext, token: string, title = `E2E exam ${Date.now()}`) {
  const now = Date.now()
  const e = await (
    await api.post('/v1/exams', {
      headers: authHeaders(token),
      data: {
        title,
        regStartAt: new Date(now - 3600_000).toISOString(),
        regEndAt: new Date(now + 3600_000).toISOString(),
        durationMin: 20,
        reconnectLimitSec: 120,
        sections: [
          { sectionCode: 'MATH', count: 3, difficultyMix: { easy: 1, medium: 1, hard: 1 } },
          { sectionCode: 'LOGIC', count: 2, difficultyMix: { easy: 1, medium: 1, hard: 0 } },
        ],
      },
    })
  ).json()
  const examId = e.data.id as string
  const slot = await (
    await api.post(`/v1/exams/${examId}/slots`, {
      headers: authHeaders(token),
      data: {
        startAt: new Date(now + 120_000).toISOString(),
        endAt: new Date(now + 2 * 3600_000).toISOString(),
        capacity: 1000,
        location: 'Online',
      },
    })
  ).json()
  await api.put(`/v1/exams/${examId}/release`, {
    headers: authHeaders(token),
    data: { releaseAt: new Date(now + 3 * 3600_000).toISOString() },
  })
  const pub = await api.post(`/v1/exams/${examId}/publish`, { headers: authHeaders(token) })
  expect(pub.ok(), await pub.text()).toBeTruthy()
  return { examId, slotId: slot.data.id as string }
}

export async function openSlotNow(slotId: string) {
  await sql`update app.exam_slots set start_at = now() - interval '1 minute' where id = ${slotId}`
}
export async function endSlotAndDueRelease(examId: string) {
  await sql`update app.exam_slots set start_at = now() - interval '3 hours', end_at = now() - interval '2 hours' where exam_id = ${examId}`
  await sql`update app.exams set release_at = now() - interval '1 second' where id = ${examId}`
}

/** Candidate sign-up through the UI, OTP from Mailpit, then sign-in. */
export async function signUpCandidate(page: Page, programCode = 'CSE') {
  resetRateLimits()
  const email = uniq('cand')
  await page.goto(`${CANDIDATE}/`)
  await page.getByTestId('cta-signup').click()
  // R-067: guided 3-step sign-up (account -> academics -> program).
  await page.getByTestId('su-name').fill('Rahima Khatun')
  await page.getByTestId('su-email').fill(email)
  await page.getByTestId('su-phone').fill('01712345678')
  await page.getByTestId('su-password').fill(PASSWORD)
  await page.getByTestId('su-next').click()
  await page.getByTestId('su-ssc').fill('5')
  await page.getByTestId('su-hsc').fill('4.83')
  await page.getByTestId('su-next').click()
  const program = page.getByTestId('su-program')
  await expect(program.locator('option')).not.toHaveCount(1)
  const value = await program
    .locator('option', { hasText: programCode === 'CSE' ? 'Computer Science' : programCode })
    .first()
    .getAttribute('value')
  await program.selectOption(value!)
  const t0 = Date.now() - 1000
  await page.getByTestId('su-submit').click()
  await expect(page).toHaveURL(/\/verify/)
  await page.getByTestId('verify-code').fill(await mailCode(email, t0))
  await page.getByTestId('verify-submit').click()
  await page.getByTestId('login-email').fill(email)
  await page.getByTestId('login-password').fill(PASSWORD)
  await page.getByTestId('login-submit').click()
  await expect(page.getByTestId('dash-name')).toHaveText('Rahima Khatun')
  return email
}

/** Registers for the slot from the dashboard, opens the slot, and starts the exam. */
export async function registerAndStart(page: Page, examId: string, slotId: string) {
  await sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${slotId}`
  await page.reload()
  const card = page.getByTestId(`exam-${examId}`)
  await card.getByTestId('slot-select').selectOption(slotId)
  await card.getByTestId('register-slot').click()
  await expect(card.getByText('Registered', { exact: true })).toBeVisible()
  await openSlotNow(slotId)
  await page.reload()
  await page.getByTestId(`exam-${examId}`).getByTestId('start-exam').click()
  await page.getByTestId('declaration').check()
  await page.getByTestId('begin-exam').click()
  await expect(page.getByTestId('exam-screen')).toBeVisible()
  await expect(page.getByTestId('q-stem')).toBeVisible()
}

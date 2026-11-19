import { randomInt } from 'node:crypto'
import { authenticator } from 'otplib'
import type { FastifyInstance } from 'fastify'
import { eq, departments, programs, sessions, users, examSlots } from '@diu/db'
import { loadConfig } from '../src/config'
import { createContext, type Ctx } from '../src/core/context'
import { buildApp } from '../src/app'
import { hmacB64url } from '../src/lib/crypto'

process.env.NODE_ENV = 'test'

export function testConfig() {
  return loadConfig({
    NODE_ENV: 'test',
    APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
    JWT_SECRET: 'test-jwt-secret-that-is-long-enough-1234567890',
    COOKIE_SECRET: 'test-cookie-secret-123',
    DATABASE_URL: process.env.TEST_DATABASE_URL!,
    VALKEY_URL: process.env.TEST_VALKEY_URL!,
    EMAIL_DRIVER: 'console',
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    ARGON2_MEMORY_KIB: '4096',
    TRUST_PROXY: 'loopback,linklocal,uniquelocal',
    ...(process.env.RENDER_WORKERS !== undefined ? { RENDER_WORKERS: process.env.RENDER_WORKERS } : {}),
    ...(process.env.TEST_S3_ENDPOINT
      ? {
          S3_ENDPOINT: process.env.TEST_S3_ENDPOINT,
          S3_BUCKET: 'diu-test',
          S3_ACCESS_KEY_ID: process.env.TEST_S3_ACCESS ?? 'diu-dev-access',
          S3_SECRET_ACCESS_KEY: process.env.TEST_S3_SECRET ?? 'diu-dev-secret-key-change-me',
          S3_FORCE_PATH_STYLE: 'true',
          S3_REGION: 'us-east-1',
        }
      : {}),
  } as NodeJS.ProcessEnv)
}

export interface TestEnv {
  ctx: Ctx
  app: FastifyInstance
  close(): Promise<void>
}

export async function setupApp(): Promise<TestEnv> {
  const ctx = createContext(testConfig(), 'test')
  const app = await buildApp(ctx, process.env.TEST_LOG_LEVEL ? {} : { logger: false })
  await app.ready()
  return {
    ctx,
    app,
    async close() {
      await app.close()
      await ctx.close()
    },
  }
}

/** Distinct client IP per call so per-IP rate limits don't interfere between tests. */
export const ip = () => `10.${randomInt(255)}.${randomInt(255)}.${randomInt(1, 255)}`

export interface Http {
  get(url: string, token?: string): Promise<Res>
  post(url: string, body?: unknown, token?: string, headers?: Record<string, string>): Promise<Res>
  patch(url: string, body?: unknown, token?: string): Promise<Res>
  put(url: string, body?: unknown, token?: string, headers?: Record<string, string>): Promise<Res>
  del(url: string, token?: string): Promise<Res>
}
export interface Res {
  status: number
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test convenience for ad-hoc JSON shapes
  body: any
  raw: string
  cookies: Array<{ name: string; value: string }>
  headers: Record<string, unknown>
}

export function http(
  app: FastifyInstance,
  opts: { client?: 'candidate' | 'console'; ip?: string; cookie?: () => string | undefined } = {},
): Http {
  const fixedIp = opts.ip ?? ip()
  const call = async (
    method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
    token?: string,
    headers: Record<string, string> = {},
  ) => {
    const cookie = opts.cookie?.()
    const res = await app.inject({
      method,
      url,
      payload: body === undefined ? undefined : typeof body === 'string' ? body : (body as object),
      headers: {
        'x-client': opts.client ?? 'candidate',
        'x-forwarded-for': fixedIp,
        ...(token ? { authorization: `Bearer ${token}` } : {}),
        ...(cookie ? { cookie } : {}),
        ...headers,
      },
    })
    let parsed: unknown = null
    try {
      parsed = res.json()
    } catch {
      parsed = null
    }
    return {
      status: res.statusCode,
      body: parsed,
      raw: res.body,
      cookies: res.cookies as Array<{ name: string; value: string }>,
      headers: res.headers,
    }
  }
  return {
    get: (u, t) => call('GET', u, undefined, t),
    post: (u, b, t, h) => call('POST', u, b ?? {}, t, h),
    patch: (u, b, t) => call('PATCH', u, b ?? {}, t),
    put: (u, b, t, h) => call('PUT', u, b ?? {}, t, h),
    del: (u, t) => call('DELETE', u, undefined, t),
  }
}

let counter = 0
export const uniqueEmail = (p = 'user') =>
  `${p}.${Date.now().toString(36)}.${++counter}.${randomInt(1e9).toString(36)}@example.test`
export const STRONG = 'correct-Horse-battery-staple-91'

/** Reads the latest queued email job for an address (emails are queued, the worker sends them). */
export async function lastEmail(ctx: Ctx, to: string) {
  const jobs = await ctx.queues.email.getJobs(['waiting', 'delayed', 'active', 'completed', 'prioritized'], 0, 1000)
  const mine = jobs.filter((j) => j?.data?.to === to).sort((a, b) => b.timestamp - a.timestamp)
  return mine[0]?.data as { template: string; data: Record<string, string> } | undefined
}

export async function programId(ctx: Ctx, code = 'CSE') {
  const [p] = await ctx.db.select().from(programs).where(eq(programs.code, code))
  return p!.id
}
export async function departmentId(ctx: Ctx, code = 'CSE') {
  const [d] = await ctx.db.select().from(departments).where(eq(departments.code, code))
  return d!
}

/** Full candidate onboarding: register → OTP from the queued email → verify → login. */
export async function candidate(env: TestEnv, opts: { program?: string; verify?: boolean } = {}) {
  const email = uniqueEmail('cand')
  let cookie: string | undefined
  const h = http(env.app, { client: 'candidate', cookie: () => cookie })
  const r = await h.post('/v1/auth/register', {
    fullName: 'Test Candidate',
    email,
    phone: '01712345678',
    programId: await programId(env.ctx, opts.program ?? 'CSE'),
    sscGpa: 5,
    hscGpa: 4.8,
    hscGroup: 'science',
    password: STRONG,
  })
  if (r.status !== 202) throw new Error(`register failed ${r.status} ${r.raw}`)
  if (opts.verify !== false) {
    const mail = await lastEmail(env.ctx, email)
    const v = await h.post('/v1/auth/verify-email', { email, code: mail!.data.code })
    if (v.status !== 200) throw new Error(`verify failed ${v.raw}`)
  }
  const login = await h.post('/v1/auth/login', { email, password: STRONG })
  if (login.status !== 200) throw new Error(`login failed ${login.raw}`)
  const rt = login.cookies.find((c) => c.name === 'rt_candidate')
  cookie = rt ? `rt_candidate=${rt.value}` : undefined
  const [u] = await env.ctx.db.select().from(users).where(eq(users.email, email))
  return { email, token: login.body.data.accessToken as string, id: u!.id, h, setCookie: (c: string) => (cookie = c) }
}

/** Creates an admin directly (like the CLI), then signs in with mandatory TOTP enrolment. */
export async function staffLogin(env: TestEnv, email: string, password = STRONG) {
  const h = http(env.app, { client: 'console' })
  const r = await h.post('/v1/auth/login', { email, password })
  if (r.status !== 200) throw new Error(`staff login failed ${r.raw}`)
  if (r.body.data.status === 'ok') return { token: r.body.data.accessToken as string, h }
  const mfaToken = r.body.data.mfaToken as string
  let secret: string
  if (r.body.data.status === 'mfa_setup_required') {
    const s = await h.post('/v1/auth/2fa/setup', { mfaToken })
    secret = s.body.data.secret
    secretByEmail.set(email, secret)
  } else secret = secretByEmail.get(email)!
  const v = await h.post('/v1/auth/2fa/verify', { mfaToken, code: authenticator.generate(secret) })
  if (v.status !== 200) throw new Error(`2fa failed ${v.raw}`)
  return {
    token: v.body.data.accessToken as string,
    h,
    recoveryCodes: v.body.data.recoveryCodes as string[] | undefined,
  }
}
export const secretByEmail = new Map<string, string>()

export async function createAdmin(env: TestEnv) {
  const { hashPassword } = await import('../src/lib/password')
  const { staffScopes } = await import('@diu/db')
  const email = uniqueEmail('admin')
  const [u] = await env.ctx.db
    .insert(users)
    .values({
      email,
      name: 'Admin',
      passwordHash: await hashPassword(STRONG),
      role: 'admin',
      emailVerifiedAt: new Date(),
    })
    .returning()
  await env.ctx.db.insert(staffScopes).values({ userId: u!.id, scopeType: 'university' })
  return { email, id: u!.id, ...(await staffLogin(env, email)) }
}

/** Invites + accepts a staff member and signs them in. */
export async function inviteStaff(
  env: TestEnv,
  inviterToken: string,
  role: 'dean' | 'dept_head' | 'faculty_member',
  scope: Record<string, unknown>,
) {
  const h = http(env.app, { client: 'console' })
  const email = uniqueEmail(role)
  const inv = await h.post('/v1/invitations', { email, name: `Test ${role}`, role, scope }, inviterToken)
  if (inv.status !== 201) throw new Error(`invite failed ${inv.raw}`)
  const acc = await h.post(`/v1/invitations/${inv.body.data.devToken}/accept`, { password: STRONG })
  if (acc.status !== 200) throw new Error(`accept failed ${acc.raw}`)
  const [u] = await env.ctx.db.select().from(users).where(eq(users.email, email))
  return { email, id: u!.id, ...(await staffLogin(env, email)) }
}

export const SMALL_SECTIONS = [
  { sectionCode: 'MATH', count: 3, difficultyMix: { easy: 1, medium: 1, hard: 1 } },
  { sectionCode: 'LOGIC', count: 2, difficultyMix: { easy: 1, medium: 1, hard: 0 } },
]

/** Creates + publishes an exam whose slot is open now. */
export async function openExam(env: TestEnv, adminToken: string, overrides: Record<string, unknown> = {}) {
  const h = http(env.app, { client: 'console' })
  const now = Date.now()
  const r = await h.post(
    '/v1/exams',
    {
      title: `Test exam ${uniqueEmail('x')}`,
      regStartAt: new Date(now - 3600_000).toISOString(),
      regEndAt: new Date(now + 3600_000).toISOString(),
      durationMin: 30,
      sections: SMALL_SECTIONS,
      ...overrides,
    },
    adminToken,
  )
  if (r.status !== 201) throw new Error(`exam create failed ${r.raw}`)
  const examId = r.body.data.id as string
  // Slot starts in the future (registration requires it), then we move it to "now" directly in the DB.
  const slot = await h.post(
    `/v1/exams/${examId}/slots`,
    {
      startAt: new Date(now + 60_000).toISOString(),
      endAt: new Date(now + 2 * 3600_000).toISOString(),
      capacity: 5000,
    },
    adminToken,
  )
  await h.put(`/v1/exams/${examId}/release`, { releaseAt: new Date(now + 3 * 3600_000).toISOString() }, adminToken)
  const pub = await h.post(`/v1/exams/${examId}/publish`, {}, adminToken)
  if (pub.status !== 200) throw new Error(`publish failed ${pub.raw}`)
  return { examId, slotId: slot.body.data.id as string }
}

export async function openSlotNow(env: TestEnv, slotId: string) {
  await env.ctx.db
    .update(examSlots)
    .set({ startAt: new Date(Date.now() - 60_000) })
    .where(eq(examSlots.id, slotId))
}

export async function startSession(
  env: TestEnv,
  c: Awaited<ReturnType<typeof candidate>>,
  examId: string,
  slotId: string,
) {
  await env.ctx.db
    .update(examSlots)
    .set({ startAt: new Date(Date.now() + 60_000) })
    .where(eq(examSlots.id, slotId))
  const reg = await c.h.post(`/v1/candidate/exams/${examId}/register`, { slotId }, c.token)
  if (reg.status !== 201) throw new Error(`exam register failed ${reg.raw}`)
  await openSlotNow(env, slotId)
  const s = await c.h.post('/v1/sessions', { examId, deviceId: 'device-aaaaaaaa', declarationAccepted: true }, c.token)
  if (s.status !== 200) throw new Error(`start failed ${s.raw}`)
  return s.body.data as {
    sessionId: string
    sessionKey: string
    items: Array<{ qid: string; index: number }>
    lastSeq: number
    deadlineAt: string
  }
}

export function signer(sessionKey: string) {
  let seq = 0
  const key = Buffer.from(sessionKey, 'base64url')
  return {
    next: (m: Record<string, unknown>) => {
      const p = JSON.stringify({ ...m, seq: ++seq })
      return { p, mac: hmacB64url(key, p) }
    },
    withSeq: (m: Record<string, unknown>, s: number) => {
      const p = JSON.stringify({ ...m, seq: s })
      return { p, mac: hmacB64url(key, p) }
    },
    get seq() {
      return seq
    },
  }
}

export async function sessionRow(env: TestEnv, id: string) {
  const [s] = await env.ctx.db.select().from(sessions).where(eq(sessions.id, id))
  return s!
}

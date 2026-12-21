import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq, refreshTokens, users } from '@diu/db'
import { buildApp } from '../src/app'
import { createContext } from '../src/core/context'
import {
  candidate,
  http,
  lastEmail,
  programId,
  setupApp,
  STRONG,
  testConfig,
  uniqueEmail,
  type TestEnv,
} from './helpers'

let env: TestEnv
beforeAll(async () => (env = await setupApp()))
afterAll(async () => env.close())

describe('auth (R-010)', () => {
  it('rejects cross-origin cookie writes and disables caching', async () => {
    for (const path of ['refresh', 'logout']) {
      const r = await env.app.inject({
        method: 'POST',
        url: `/v1/auth/${path}`,
        headers: { origin: 'https://preview.pages.dev' },
      })
      expect(r.statusCode).toBe(403)
      expect(r.headers['cache-control']).toContain('no-store')
    }
  })
  it('health/ready and the error envelope', async () => {
    const h = http(env.app)
    expect((await h.get('/v1/health')).body.data.status).toBe('ok')
    expect((await h.get('/v1/ready')).body.data.ready).toBe(true)
    const nf = await h.get('/v1/nope')
    expect(nf.status).toBe(404)
    expect(nf.body).toMatchObject({
      error: { code: 'NOT_FOUND' },
      requestId: expect.any(String),
      serverTime: expect.any(String),
    })
    const bad = await h.post('/v1/auth/login', { email: 'not-an-email' })
    expect(bad.status).toBe(400)
    expect(bad.body.error.code).toBe('VALIDATION_FAILED')
  })

  it('register → verify (OTP) → login → /me', async () => {
    const c = await candidate(env)
    const me = await c.h.get('/v1/me', c.token)
    expect(me.status).toBe(200)
    expect(me.body.data).toMatchObject({
      email: c.email,
      role: 'candidate',
      emailVerified: true,
      profile: { phone: '+8801712345678' },
    })
  })

  it('rejects weak passwords and invalid BD phones', async () => {
    const h = http(env.app)
    const base = {
      fullName: 'X Y',
      email: uniqueEmail(),
      phone: '01712345678',
      programId: await programId(env.ctx),
      sscGpa: 5,
      hscGpa: 5,
      hscGroup: 'science',
    }
    expect((await h.post('/v1/auth/register', { ...base, password: 'password123' })).body.error.code).toBe(
      'VALIDATION_FAILED',
    )
    expect((await h.post('/v1/auth/register', { ...base, phone: '0123', password: STRONG })).status).toBe(400)
  })

  it('does not enumerate accounts on register / forgot / login', async () => {
    const c = await candidate(env)
    const h = http(env.app)
    const base = {
      fullName: 'X Y',
      phone: '01712345678',
      programId: await programId(env.ctx),
      sscGpa: 5,
      hscGpa: 5,
      hscGroup: 'science',
      password: STRONG,
    }
    const existing = await h.post('/v1/auth/register', { ...base, email: c.email })
    const fresh = await h.post('/v1/auth/register', { ...base, email: uniqueEmail() })
    expect(existing.status).toBe(fresh.status)
    expect(existing.body.data).toEqual(fresh.body.data)
    const f1 = await h.post('/v1/auth/forgot', { email: c.email })
    const f2 = await h.post('/v1/auth/forgot', { email: uniqueEmail() })
    expect([f1.status, f1.body.data]).toEqual([f2.status, f2.body.data])
    const l1 = await h.post('/v1/auth/login', { email: c.email, password: 'wrong-password-123' })
    const l2 = await h.post('/v1/auth/login', { email: uniqueEmail(), password: 'wrong-password-123' })
    expect(l1.status).toBe(401)
    expect(l1.body.error).toEqual(l2.body.error)
  })

  it('locks the account after 5 failures with the same generic 401', async () => {
    const c = await candidate(env)
    const h = http(env.app)
    for (let i = 0; i < 5; i++)
      expect((await h.post('/v1/auth/login', { email: c.email, password: 'nope-nope-nope' })).status).toBe(401)
    const locked = await h.post('/v1/auth/login', { email: c.email, password: STRONG })
    expect(locked.status).toBe(401)
    expect(locked.body.error.message).toBe('Invalid email or password')
    const [u] = await env.ctx.db.select().from(users).where(eq(users.email, c.email))
    expect(u!.lockedUntil!.getTime()).toBeGreaterThan(Date.now())
  })

  it('fails closed only for authentication when the limiter store fails', async () => {
    // @fastify/rate-limit defines this Lua command dynamically on the Redis client.
    const redis = env.ctx.redis as typeof env.ctx.redis & { rateLimit(): void }
    const limiter = vi.spyOn(redis, 'rateLimit').mockImplementation(() => {
      throw new Error('simulated limiter outage')
    })
    try {
      const h = http(env.app)
      for (const path of [
        'register',
        'login',
        'verify-email',
        'resend-otp',
        '2fa/setup',
        '2fa/verify',
        'forgot',
        'reset',
        'refresh',
      ]) {
        const r = await h.post(`/v1/auth/${path}`, {})
        expect(r.status, path).toBe(503)
        expect(r.headers['retry-after']).toBe('1')
        expect(r.body.error.code).toBe('RATE_LIMITED')
        expect(r.raw).not.toContain('simulated limiter outage')
      }
      expect((await h.get('/v1/programs/public')).status).toBe(200)
    } finally {
      limiter.mockRestore()
    }
  })

  it('rate-limits login per IP (429)', async () => {
    const h = http(env.app)
    let last = 0
    for (let i = 0; i < 11; i++) last = (await h.post('/v1/auth/login', { email: uniqueEmail(), password: 'x' })).status
    expect(last).toBe(429)
  })

  it('rotates refresh tokens and revokes the family on reuse', async () => {
    const c = await candidate(env)
    const [first] = await env.ctx.db.select().from(refreshTokens).where(eq(refreshTokens.userId, c.id))
    const loginCookie = (await env.ctx.db.select().from(refreshTokens).where(eq(refreshTokens.userId, c.id))).length
    expect(loginCookie).toBe(1)
    // Use the original cookie (captured by the helper) to refresh.
    const r1 = await c.h.post('/v1/auth/refresh')
    expect(r1.status).toBe(200)
    const newCookie = r1.cookies.find((x) => x.name === 'rt_candidate')!.value
    expect(r1.body.data.accessToken).toBeTruthy()
    // Replay the OLD token → reuse → the whole family is revoked (including the new one).
    const replay = await c.h.post('/v1/auth/refresh')
    expect(replay.status).toBe(401)
    c.setCookie(`rt_candidate=${newCookie}`)
    const afterReuse = await c.h.post('/v1/auth/refresh')
    expect(afterReuse.status).toBe(401)
    const fam = await env.ctx.db.select().from(refreshTokens).where(eq(refreshTokens.familyId, first!.familyId))
    expect(fam.every((t) => t.revokedAt)).toBe(true)
  })

  it('password reset by OTP revokes all refresh tokens', async () => {
    const c = await candidate(env)
    const h = http(env.app)
    await h.post('/v1/auth/forgot', { email: c.email })
    const mail = await lastEmail(env.ctx, c.email)
    expect(mail?.template).toBe('otp_reset')
    const NEW = 'another-Strong-passphrase-77'
    expect((await h.post('/v1/auth/reset', { email: c.email, code: '000000', password: NEW })).status).toBe(400)
    expect((await h.post('/v1/auth/reset', { email: c.email, code: mail!.data.code, password: NEW })).status).toBe(200)
    expect((await c.h.post('/v1/auth/refresh')).status).toBe(401)
    expect((await h.post('/v1/auth/login', { email: c.email, password: NEW })).status).toBe(200)
  })

  it('OTP: max 5 attempts', async () => {
    const c = await candidate(env, { verify: false })
    const h = http(env.app)
    const mail = await lastEmail(env.ctx, c.email)
    for (let i = 0; i < 5; i++)
      await h.post('/v1/auth/verify-email', {
        email: c.email,
        code: mail!.data.code === '111111' ? '222222' : '111111',
      })
    expect((await h.post('/v1/auth/verify-email', { email: c.email, code: mail!.data.code })).status).toBe(400)
  })

  it('a spoofed X-Forwarded-For from a public client cannot change its rate-limit identity', async () => {
    const app = env.app
    let last = 0
    for (let i = 0; i < 11; i++) {
      // Real client 203.0.113.9 (public) behind the proxy; it prepends a fresh fake address every time.
      const r = await app.inject({
        method: 'POST',
        url: '/v1/auth/login',
        payload: { email: `x${i}@example.test`, password: 'x' },
        headers: { 'x-client': 'candidate', 'x-forwarded-for': `198.51.100.${i}, 203.0.113.9` },
      })
      last = r.statusCode
    }
    expect(last).toBe(429)
  })

  it('candidate credentials do not work on the console', async () => {
    const c = await candidate(env)
    const h = http(env.app, { client: 'console' })
    expect((await h.post('/v1/auth/login', { email: c.email, password: STRONG })).status).toBe(401)
  })
})

describe('Cloudflare Turnstile (D-06d)', () => {
  let mock: Server
  let mockUrl = ''
  const seen: Array<Record<string, string>> = []
  let tenv: TestEnv
  const boot = async (verifyUrl: string): Promise<TestEnv> => {
    const ctx = createContext(
      { ...testConfig(), TURNSTILE_SECRET: 'ts-secret', TURNSTILE_VERIFY_URL: verifyUrl },
      'test',
    )
    const app = await buildApp(ctx, { logger: false })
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
  beforeAll(async () => {
    // A local siteverify: token "good" passes, anything else fails. Records the form it received.
    mock = createServer((req, res) => {
      let raw = ''
      req.on('data', (c) => (raw += c))
      req.on('end', () => {
        const form = Object.fromEntries(new URLSearchParams(raw))
        seen.push(form)
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify({ success: form.response === 'good' }))
      })
    })
    await new Promise<void>((r) => mock.listen(0, '127.0.0.1', r))
    mockUrl = `http://127.0.0.1:${(mock.address() as AddressInfo).port}/siteverify`
    tenv = await boot(mockUrl)
  })
  afterAll(async () => {
    await tenv.close()
    await new Promise((r) => mock.close(r))
  })

  const regBody = async (extra: Record<string, unknown> = {}) => ({
    fullName: 'T Candidate',
    email: uniqueEmail('ts'),
    phone: '01712345678',
    programId: await programId(env.ctx),
    sscGpa: 5,
    hscGpa: 4.8,
    hscGroup: 'science',
    password: STRONG,
    ...extra,
  })

  it('rejects register / login / forgot without a token', async () => {
    const h = () => http(tenv.app)
    for (const [url, body] of [
      ['/v1/auth/register', await regBody()],
      ['/v1/auth/login', { email: uniqueEmail(), password: STRONG }],
      ['/v1/auth/forgot', { email: uniqueEmail() }],
    ] as const) {
      const r = await h().post(url, body)
      expect(r.status, url).toBe(403)
      expect(r.body.error.code).toBe('FORBIDDEN')
      expect(r.body.error.details.reason).toBe('CAPTCHA_FAILED')
    }
  })

  it('rejects a token the verifier refuses', async () => {
    const h = () => http(tenv.app)
    expect((await h().post('/v1/auth/register', await regBody({ turnstileToken: 'bad' }))).status).toBe(403)
    expect(
      (await h().post('/v1/auth/login', { email: uniqueEmail(), password: STRONG, turnstileToken: 'bad' })).status,
    ).toBe(403)
    expect((await h().post('/v1/auth/forgot', { email: uniqueEmail(), turnstileToken: 'bad' })).status).toBe(403)
  })

  it('accepts a token the verifier approves, and sends secret/response/remoteip', async () => {
    const c = await candidate(env)
    const h = http(tenv.app, { ip: '10.9.8.7' })
    seen.length = 0
    const login = await h.post('/v1/auth/login', { email: c.email, password: STRONG, turnstileToken: 'good' })
    expect(login.status).toBe(200)
    expect(seen.at(-1)).toMatchObject({ secret: 'ts-secret', response: 'good', remoteip: '10.9.8.7' })
    expect(
      (await http(tenv.app).post('/v1/auth/forgot', { email: uniqueEmail(), turnstileToken: 'good' })).status,
    ).toBe(202)
    expect((await http(tenv.app).post('/v1/auth/register', await regBody({ turnstileToken: 'good' }))).status).toBe(202)
  })

  it('a wrong password with a valid token is still the generic 401', async () => {
    const r = await http(tenv.app).post('/v1/auth/login', {
      email: uniqueEmail(),
      password: STRONG,
      turnstileToken: 'good',
    })
    expect(r.status).toBe(401)
  })

  it('fails closed when the verifier is unreachable', async () => {
    const dead = await new Promise<number>((r) => {
      const s = createServer().listen(0, '127.0.0.1', () => {
        const port = (s.address() as AddressInfo).port
        s.close(() => r(port))
      })
    })
    const down = await boot(`http://127.0.0.1:${dead}/siteverify`)
    try {
      const r = await http(down.app).post('/v1/auth/login', {
        email: uniqueEmail(),
        password: STRONG,
        turnstileToken: 'good',
      })
      expect(r.status).toBe(403)
      expect(r.body.error.details.reason).toBe('CAPTCHA_FAILED')
    } finally {
      await down.close()
    }
  })
})

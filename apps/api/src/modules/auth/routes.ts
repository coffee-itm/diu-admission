import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { authenticator } from 'otplib'
import QRCode from 'qrcode'
import { z } from 'zod'
import { and, candidateProfiles, eq, isNull, programs, refreshTokens, users } from '@diu/db'
import { MFA_REQUIRED_ROLES } from '@diu/domain'
import {
  forgotBody,
  loginBody,
  loginResponse,
  meResponse,
  mfaSetupBody,
  mfaVerifyBody,
  registerBody,
  resendOtpBody,
  resetBody,
  verifyEmailBody,
} from '@diu/schemas'
import { decrypt, encrypt, randomToken, sha256 } from '../../lib/crypto'
import { AppError } from '../../lib/errors'
import { clientApp, ok } from '../../lib/http'
import { hashPassword, passwordStrength, verifyPassword } from '../../lib/password'
import { requireTurnstile } from '../../lib/turnstile'
import { invalidateActor } from '../../plugins/auth'
import {
  buildMe,
  clearRefreshCookie,
  consumeOtp,
  cookieName,
  issueOtp,
  issueTokens,
  revokeAllForUser,
  rotateRefresh,
} from './service'

authenticator.options = { window: 1 }
const GENERIC_LOGIN = 'Invalid email or password'
const LOCK_AFTER = 5
const LOCK_MS = 15 * 60_000
const MFA_TTL = 5 * 60

const envelope = <T extends z.ZodType>(data: T) => z.object({ data, serverTime: z.string() })
const accepted = envelope(z.object({ ok: z.literal(true) }))

function assertStrong(password: string, inputs: string[]) {
  const s = passwordStrength(password, inputs)
  if (s.score < 3)
    throw new AppError('VALIDATION_FAILED', 'Password is too weak', {
      field: 'password',
      warning: s.warning || 'Use a longer, less predictable password',
      suggestions: s.suggestions,
    })
}

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  // F-AUTH-01 — never reveals whether the email exists.
  app.post(
    '/auth/register',
    {
      schema: { body: registerBody, response: { 202: accepted } },
      config: { rateLimit: { max: 5, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      const b = req.body
      await requireTurnstile(ctx, b.turnstileToken, req.ip)
      assertStrong(b.password, [b.email, b.fullName, b.phone])
      const [program] = await ctx.db
        .select()
        .from(programs)
        .where(and(eq(programs.id, b.programId), eq(programs.active, true)))
      if (!program) throw new AppError('VALIDATION_FAILED', 'Choose a valid program', { field: 'programId' })
      const [existing] = await ctx.db.select().from(users).where(eq(users.email, b.email))
      if (existing) {
        if (existing.role === 'candidate' && !existing.emailVerifiedAt) await issueOtp(ctx, existing, 'verify_email')
        return reply.status(202).send(ok({ ok: true as const }))
      }
      const passwordHash = await hashPassword(b.password)
      const user = await ctx.db.transaction(async (tx) => {
        const [u] = await tx
          .insert(users)
          .values({ email: b.email, name: b.fullName, passwordHash, role: 'candidate' })
          .onConflictDoNothing()
          .returning()
        if (!u) return null
        await tx.insert(candidateProfiles).values({
          userId: u.id,
          fullName: b.fullName,
          phone: b.phone,
          programId: b.programId,
          sscGpa: b.sscGpa,
          hscGpa: b.hscGpa,
          hscGroup: b.hscGroup,
        })
        return u
      })
      if (user) await issueOtp(ctx, user, 'verify_email', { enforceCooldown: false })
      return reply.status(202).send(ok({ ok: true as const }))
    },
  )

  // F-AUTH-02
  app.post(
    '/auth/verify-email',
    { schema: { body: verifyEmailBody }, config: { rateLimit: { max: 20, timeWindow: '10 minutes' } } },
    async (req) => {
      const [u] = await ctx.db.select().from(users).where(eq(users.email, req.body.email))
      if (u?.emailVerifiedAt) return ok({ verified: true })
      if (!u || !(await consumeOtp(ctx, u.id, 'verify_email', req.body.code)))
        throw new AppError('VALIDATION_FAILED', 'Invalid or expired code', { field: 'code' })
      await ctx.db.update(users).set({ emailVerifiedAt: new Date() }).where(eq(users.id, u.id))
      return ok({ verified: true })
    },
  )

  app.post(
    '/auth/resend-otp',
    {
      schema: { body: resendOtpBody, response: { 202: accepted } },
      config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    },
    async (req, reply) => {
      const [u] = await ctx.db.select().from(users).where(eq(users.email, req.body.email))
      if (u && u.status === 'active') {
        if (req.body.purpose === 'verify_email' && !u.emailVerifiedAt) await issueOtp(ctx, u, 'verify_email')
        if (req.body.purpose === 'reset_password') await issueOtp(ctx, u, 'reset_password')
      }
      return reply.status(202).send(ok({ ok: true as const }))
    },
  )

  // F-AUTH-03 — generic 401, per-account lockout, per-IP rate limit.
  app.post(
    '/auth/login',
    {
      schema: { body: loginBody, response: { 200: envelope(loginResponse) } },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
    },
    async (req, reply) => {
      const client = clientApp(req)
      await requireTurnstile(ctx, req.body.turnstileToken, req.ip)
      const [u] = await ctx.db.select().from(users).where(eq(users.email, req.body.email))
      const valid = await verifyPassword(u?.passwordHash, req.body.password)
      const fail = () => new AppError('UNAUTHENTICATED', GENERIC_LOGIN)
      if (!u || u.status !== 'active') throw fail()
      if (u.lockedUntil && u.lockedUntil > new Date()) throw fail()
      if (!valid) {
        const fails = u.failedLogins + 1
        await ctx.db
          .update(users)
          .set(
            fails >= LOCK_AFTER
              ? { failedLogins: 0, lockedUntil: new Date(Date.now() + LOCK_MS) }
              : { failedLogins: fails },
          )
          .where(eq(users.id, u.id))
        throw fail()
      }
      const isCandidate = u.role === 'candidate'
      if ((client === 'candidate') !== isCandidate) throw fail()
      await ctx.db
        .update(users)
        .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
        .where(eq(users.id, u.id))

      if (!isCandidate && (u.totpEnabled || MFA_REQUIRED_ROLES.includes(u.role))) {
        const setup = !u.totpEnabled
        const mfaToken = await ctx.jwt.sign({ sub: u.id, typ: 'mfa', setup, client }, MFA_TTL)
        return ok({ status: setup ? ('mfa_setup_required' as const) : ('mfa_required' as const), mfaToken })
      }
      const t = await issueTokens(ctx, req, reply, u)
      return ok({ status: 'ok' as const, ...t })
    },
  )

  // F-AUTH-06 — TOTP enrolment during login (mandatory roles) …
  app.post(
    '/auth/2fa/setup',
    { schema: { body: mfaSetupBody }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req) => {
      const claims = await ctx.jwt.verify<{ sub: string; typ: 'mfa'; setup: boolean; client: string }>(
        req.body.mfaToken,
        'mfa',
      )
      if (!claims?.setup) throw new AppError('UNAUTHENTICATED', 'Sign in again')
      const [u] = await ctx.db.select().from(users).where(eq(users.id, claims.sub))
      if (!u || u.totpEnabled) throw new AppError('UNAUTHENTICATED', 'Sign in again')
      return ok(await startTotp(u.id, u.email))
    },
  )

  async function startTotp(userId: string, email: string) {
    const secret = authenticator.generateSecret()
    await ctx.db
      .update(users)
      .set({ totpSecretEnc: encrypt(ctx.config.encryptionKey, secret) })
      .where(eq(users.id, userId))
    const otpauthUrl = authenticator.keyuri(email, 'DIU Admission', secret)
    return { secret, otpauthUrl, qrDataUrl: await QRCode.toDataURL(otpauthUrl, { margin: 1, width: 220 }) }
  }

  function makeRecoveryCodes() {
    const codes = Array.from({ length: 10 }, () => randomToken(8).slice(0, 10).toUpperCase())
    return { codes, hashes: codes.map((c) => sha256(c)) }
  }

  // … and the second factor itself (code or recovery code).
  app.post(
    '/auth/2fa/verify',
    { schema: { body: mfaVerifyBody }, config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const claims = await ctx.jwt.verify<{ sub: string; typ: 'mfa'; setup: boolean; client: string }>(
        req.body.mfaToken,
        'mfa',
      )
      if (!claims || claims.client !== clientApp(req)) throw new AppError('UNAUTHENTICATED', 'Sign in again')
      const [u] = await ctx.db.select().from(users).where(eq(users.id, claims.sub))
      if (!u || u.status !== 'active' || !u.totpSecretEnc) throw new AppError('UNAUTHENTICATED', 'Sign in again')
      let okCode = false
      let recoveryCodes: string[] | undefined
      if (req.body.recoveryCode && u.totpEnabled) {
        const h = sha256(req.body.recoveryCode.trim().toUpperCase())
        if (u.recoveryCodes.includes(h)) {
          okCode = true
          await ctx.db
            .update(users)
            .set({ recoveryCodes: u.recoveryCodes.filter((x) => x !== h) })
            .where(eq(users.id, u.id))
        }
      } else if (req.body.code) {
        okCode = authenticator.check(req.body.code, decrypt(ctx.config.encryptionKey, u.totpSecretEnc).toString())
      }
      if (!okCode) throw new AppError('VALIDATION_FAILED', 'Invalid code', { field: 'code' })
      if (!u.totpEnabled) {
        const rc = makeRecoveryCodes()
        recoveryCodes = rc.codes
        await ctx.db.update(users).set({ totpEnabled: true, recoveryCodes: rc.hashes }).where(eq(users.id, u.id))
        await invalidateActor(ctx, u.id)
      }
      const t = await issueTokens(ctx, req, reply, u)
      return ok({ ...t, ...(recoveryCodes ? { recoveryCodes } : {}) })
    },
  )

  // Optional 2FA for Faculty Members (and re-enrolment) from inside the console.
  app.post('/me/2fa/setup', { onRequest: app.requireStaff }, async (req) => {
    const [u] = await ctx.db.select().from(users).where(eq(users.id, req.actor!.id))
    if (u!.totpEnabled) throw new AppError('CONFLICT', '2FA is already enabled')
    return ok(await startTotp(u!.id, u!.email))
  })
  app.post(
    '/me/2fa/enable',
    { onRequest: app.requireStaff, schema: { body: z.object({ code: z.string().regex(/^\d{6}$/) }) } },
    async (req) => {
      const [u] = await ctx.db.select().from(users).where(eq(users.id, req.actor!.id))
      if (!u?.totpSecretEnc || u.totpEnabled) throw new AppError('CONFLICT', 'Start 2FA setup first')
      if (!authenticator.check(req.body.code, decrypt(ctx.config.encryptionKey, u.totpSecretEnc).toString()))
        throw new AppError('VALIDATION_FAILED', 'Invalid code', { field: 'code' })
      const rc = makeRecoveryCodes()
      await ctx.db.update(users).set({ totpEnabled: true, recoveryCodes: rc.hashes }).where(eq(users.id, u.id))
      return ok({ recoveryCodes: rc.codes })
    },
  )

  // F-AUTH-04
  app.post('/auth/refresh', { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } }, async (req, reply) =>
    ok(await rotateRefresh(ctx, req, reply)),
  )

  app.post('/auth/logout', async (req, reply) => {
    const raw = req.cookies[cookieName(clientApp(req))]
    if (raw) {
      const [tok] = await ctx.db
        .select()
        .from(refreshTokens)
        .where(eq(refreshTokens.tokenHash, sha256(raw)))
      if (tok)
        await ctx.db
          .update(refreshTokens)
          .set({ revokedAt: new Date() })
          .where(and(eq(refreshTokens.familyId, tok.familyId), isNull(refreshTokens.revokedAt)))
    }
    clearRefreshCookie(req, reply, ctx.config.COOKIE_SAME_SITE)
    return ok({ ok: true })
  })

  // F-AUTH-08
  app.post('/auth/logout-all', { onRequest: app.authenticate }, async (req, reply) => {
    await revokeAllForUser(ctx, req.actor!.id)
    clearRefreshCookie(req, reply, ctx.config.COOKIE_SAME_SITE)
    return ok({ ok: true })
  })

  app.get('/me/devices', { onRequest: app.authenticate }, async (req) => {
    const rows = await ctx.db
      .select({
        familyId: refreshTokens.familyId,
        client: refreshTokens.client,
        ip: refreshTokens.ip,
        userAgent: refreshTokens.userAgent,
        createdAt: refreshTokens.createdAt,
        expiresAt: refreshTokens.expiresAt,
      })
      .from(refreshTokens)
      .where(
        and(eq(refreshTokens.userId, req.actor!.id), isNull(refreshTokens.revokedAt), isNull(refreshTokens.usedAt)),
      )
    return ok(rows.filter((r) => r.expiresAt > new Date()))
  })
  app.delete(
    '/me/devices/:familyId',
    { onRequest: app.authenticate, schema: { params: z.object({ familyId: z.uuid() }) } },
    async (req) => {
      await ctx.db
        .update(refreshTokens)
        .set({ revokedAt: new Date() })
        .where(and(eq(refreshTokens.userId, req.actor!.id), eq(refreshTokens.familyId, req.params.familyId)))
      return ok({ ok: true })
    },
  )

  // F-AUTH-05
  app.post(
    '/auth/forgot',
    {
      schema: { body: forgotBody, response: { 202: accepted } },
      config: { rateLimit: { max: 5, timeWindow: '10 minutes' } },
    },
    async (req, reply) => {
      await requireTurnstile(ctx, req.body.turnstileToken, req.ip)
      const [u] = await ctx.db.select().from(users).where(eq(users.email, req.body.email))
      if (u && u.status === 'active') await issueOtp(ctx, u, 'reset_password')
      return reply.status(202).send(ok({ ok: true as const }))
    },
  )

  app.post(
    '/auth/reset',
    { schema: { body: resetBody }, config: { rateLimit: { max: 10, timeWindow: '10 minutes' } } },
    async (req) => {
      const [u] = await ctx.db.select().from(users).where(eq(users.email, req.body.email))
      if (!u || !(await consumeOtp(ctx, u.id, 'reset_password', req.body.code)))
        throw new AppError('VALIDATION_FAILED', 'Invalid or expired code', { field: 'code' })
      assertStrong(req.body.password, [u.email, u.name])
      await ctx.db
        .update(users)
        .set({
          passwordHash: await hashPassword(req.body.password),
          failedLogins: 0,
          lockedUntil: null,
          emailVerifiedAt: u.emailVerifiedAt ?? new Date(),
        })
        .where(eq(users.id, u.id))
      await revokeAllForUser(ctx, u.id)
      return ok({ ok: true })
    },
  )

  app.get('/me', { onRequest: app.authenticate, schema: { response: { 200: envelope(meResponse) } } }, async (req) =>
    ok(await buildMe(ctx, req.actor!.id)),
  )
}

export default routes

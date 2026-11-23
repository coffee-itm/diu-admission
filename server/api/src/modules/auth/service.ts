import type { FastifyReply, FastifyRequest } from 'fastify'
import { v7 as uuidv7 } from 'uuid'
import {
  and,
  candidateProfiles,
  departments,
  desc,
  eq,
  gt,
  isNull,
  otpCodes,
  programs,
  refreshTokens,
  staffScopes,
  users,
} from '@diu/db'
import type { Me } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import { enqueueEmail } from '../../core/email'
import { K } from '../../core/keys'
import { hmacHex, otp6, randomToken, safeEqual, sha256 } from '../../lib/crypto'
import { AppError } from '../../lib/errors'
import { clientApp, type ClientApp } from '../../lib/http'
import { ACCESS_TTL_SEC } from '../../lib/jwt'

export const OTP_TTL_MS = 10 * 60_000
export const OTP_MAX_ATTEMPTS = 5
const REFRESH_TTL_MS: Record<ClientApp, number> = { candidate: 7 * 24 * 3600_000, console: 12 * 3600_000 }

export const cookieName = (client: ClientApp) => `rt_${client}`
const COOKIE_PATH = '/v1/auth'

export async function buildMe(ctx: Ctx, userId: string): Promise<Me> {
  const [u] = await ctx.db.select().from(users).where(eq(users.id, userId))
  if (!u) throw new AppError('UNAUTHENTICATED', 'Account not found')
  const scopes = await ctx.db
    .select({
      type: staffScopes.scopeType,
      facultyId: staffScopes.facultyId,
      departmentId: staffScopes.departmentId,
      depFaculty: departments.facultyId,
    })
    .from(staffScopes)
    .leftJoin(departments, eq(departments.id, staffScopes.departmentId))
    .where(eq(staffScopes.userId, userId))
  const [p] = await ctx.db
    .select({ profile: candidateProfiles, programName: programs.name })
    .from(candidateProfiles)
    .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
    .where(eq(candidateProfiles.userId, userId))
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    role: u.role,
    emailVerified: !!u.emailVerifiedAt,
    totpEnabled: u.totpEnabled,
    scopes: scopes.map((s) => ({
      type: s.type,
      facultyId: s.facultyId ?? s.depFaculty ?? null,
      departmentId: s.departmentId ?? null,
    })),
    profile: p
      ? {
          fullName: p.profile.fullName,
          phone: p.profile.phone,
          programId: p.profile.programId,
          programName: p.programName,
          sscGpa: Number(p.profile.sscGpa),
          hscGpa: Number(p.profile.hscGpa),
          hscGroup: p.profile.hscGroup,
        }
      : null,
  }
}

const otpHash = (ctx: Ctx, userId: string, purpose: string, code: string) =>
  hmacHex(ctx.config.encryptionKey, `${userId}:${purpose}:${code}`)

/** Issues a new OTP (invalidating older ones) and queues the email. Enforces cooldown + per-user rate (§13.7). */
export async function issueOtp(
  ctx: Ctx,
  user: { id: string; email: string; name: string },
  purpose: 'verify_email' | 'reset_password',
  opts: { enforceCooldown?: boolean } = {},
) {
  if (opts.enforceCooldown !== false) {
    const cool = await ctx.redis.set(K.otpCooldown(user.id, purpose), '1', 'EX', 60, 'NX')
    if (!cool) return false
  }
  const n = await ctx.redis.incr(K.otpRate(user.id))
  if (n === 1) await ctx.redis.expire(K.otpRate(user.id), 600)
  if (n > 5) return false
  const code = otp6()
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(otpCodes)
      .set({ consumedAt: new Date() })
      .where(and(eq(otpCodes.userId, user.id), eq(otpCodes.purpose, purpose), isNull(otpCodes.consumedAt)))
    await tx.insert(otpCodes).values({
      userId: user.id,
      purpose,
      codeHash: otpHash(ctx, user.id, purpose, code),
      expiresAt: new Date(Date.now() + OTP_TTL_MS),
    })
    await enqueueEmail(ctx, tx, {
      to: user.email,
      userId: user.id,
      template: purpose === 'verify_email' ? 'otp_verify' : 'otp_reset',
      data: { name: user.name, code, minutes: 10 },
    })
  })
  return true
}

/** Checks a code: 6 digits, 10-min expiry, max 5 attempts (F-AUTH-02). Consumes it on success. */
export async function consumeOtp(
  ctx: Ctx,
  userId: string,
  purpose: 'verify_email' | 'reset_password',
  code: string,
): Promise<boolean> {
  const [row] = await ctx.db
    .select()
    .from(otpCodes)
    .where(
      and(
        eq(otpCodes.userId, userId),
        eq(otpCodes.purpose, purpose),
        isNull(otpCodes.consumedAt),
        gt(otpCodes.expiresAt, new Date()),
      ),
    )
    .orderBy(desc(otpCodes.createdAt))
    .limit(1)
  if (!row || row.attempts >= OTP_MAX_ATTEMPTS) return false
  if (!safeEqual(row.codeHash, otpHash(ctx, userId, purpose, code))) {
    await ctx.db
      .update(otpCodes)
      .set({ attempts: row.attempts + 1 })
      .where(eq(otpCodes.id, row.id))
    return false
  }
  const done = await ctx.db
    .update(otpCodes)
    .set({ consumedAt: new Date() })
    .where(and(eq(otpCodes.id, row.id), isNull(otpCodes.consumedAt)))
    .returning({ id: otpCodes.id })
  return done.length === 1
}

export async function issueTokens(
  ctx: Ctx,
  req: FastifyRequest,
  reply: FastifyReply,
  user: { id: string; role: Me['role']; emailVerifiedAt: Date | null },
  familyId?: string,
) {
  const client = clientApp(req)
  const accessToken = await ctx.jwt.sign(
    { sub: user.id, role: user.role, ev: !!user.emailVerifiedAt, typ: 'access' },
    ACCESS_TTL_SEC,
  )
  const refresh = randomToken(32)
  const expiresAt = new Date(Date.now() + REFRESH_TTL_MS[client])
  await ctx.db.insert(refreshTokens).values({
    userId: user.id,
    familyId: familyId ?? uuidv7(),
    tokenHash: sha256(refresh),
    client,
    expiresAt,
    ip: req.ip,
    userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
  })
  reply.setCookie(cookieName(client), refresh, {
    httpOnly: true,
    secure: true,
    // Vercel frontends + codespace API are different sites → COOKIE_SAME_SITE=none in that topology.
    sameSite: ctx.config.COOKIE_SAME_SITE,
    path: COOKIE_PATH,
    expires: expiresAt,
  })
  return { accessToken, expiresIn: ACCESS_TTL_SEC, user: await buildMe(ctx, user.id) }
}

export function clearRefreshCookie(
  req: FastifyRequest,
  reply: FastifyReply,
  sameSite: 'strict' | 'lax' | 'none' = 'strict',
) {
  reply.clearCookie(cookieName(clientApp(req)), { path: COOKIE_PATH, httpOnly: true, secure: true, sameSite })
}

/**
 * Rotation with reuse detection (F-AUTH-04): a used or revoked token presented again revokes the whole family.
 */
export async function rotateRefresh(ctx: Ctx, req: FastifyRequest, reply: FastifyReply) {
  const client = clientApp(req)
  const raw = req.cookies[cookieName(client)]
  if (!raw) throw new AppError('UNAUTHENTICATED', 'No session')
  const [tok] = await ctx.db
    .select()
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, sha256(raw)))
  if (!tok || tok.client !== client) {
    clearRefreshCookie(req, reply, ctx.config.COOKIE_SAME_SITE)
    throw new AppError('UNAUTHENTICATED', 'Session expired')
  }
  if (tok.usedAt || tok.revokedAt) {
    await ctx.db
      .update(refreshTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(refreshTokens.familyId, tok.familyId), isNull(refreshTokens.revokedAt)))
    req.log.warn({ userId: tok.userId, familyId: tok.familyId }, 'refresh token reuse detected — family revoked')
    clearRefreshCookie(req, reply, ctx.config.COOKIE_SAME_SITE)
    throw new AppError('UNAUTHENTICATED', 'Session expired')
  }
  if (tok.expiresAt < new Date()) {
    clearRefreshCookie(req, reply, ctx.config.COOKIE_SAME_SITE)
    throw new AppError('UNAUTHENTICATED', 'Session expired')
  }
  const claimed = await ctx.db
    .update(refreshTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(refreshTokens.id, tok.id), isNull(refreshTokens.usedAt)))
    .returning({ id: refreshTokens.id })
  if (claimed.length === 0) {
    await ctx.db.update(refreshTokens).set({ revokedAt: new Date() }).where(eq(refreshTokens.familyId, tok.familyId))
    throw new AppError('UNAUTHENTICATED', 'Session expired')
  }
  const [u] = await ctx.db.select().from(users).where(eq(users.id, tok.userId))
  if (!u || u.status !== 'active') throw new AppError('UNAUTHENTICATED', 'Session expired')
  return issueTokens(ctx, req, reply, u, tok.familyId)
}

export async function revokeAllForUser(ctx: Ctx, userId: string) {
  await ctx.db
    .update(refreshTokens)
    .set({ revokedAt: new Date() })
    .where(and(eq(refreshTokens.userId, userId), isNull(refreshTokens.revokedAt)))
}

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  and,
  departments,
  desc,
  eq,
  faculties,
  gt,
  ilike,
  inArray,
  invitations,
  isNull,
  ne,
  or,
  sql,
  staffScopes,
  users,
  type DbOrTx,
} from '@diu/db'
import { assignableRoles, canManageUser, scopeFilter, type Actor, type Role, type ScopeType } from '@diu/domain'
import { acceptInviteBody, inviteBody, updateUserBody } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import { writeAudit } from '../../core/audit'
import { enqueueEmail } from '../../core/email'
import { randomToken, sha256 } from '../../lib/crypto'
import { AppError, forbidden, notFound } from '../../lib/errors'
import { iso, ok } from '../../lib/http'
import { hashPassword, passwordStrength } from '../../lib/password'
import { invalidateActor } from '../../plugins/auth'
import { revokeAllForUser } from '../auth/service'

const INVITE_TTL_MS = 72 * 3600_000

type ScopeIn = { type: ScopeType; facultyId?: string | null; departmentId?: string | null }

/** Normalizes a scope: department scopes get their faculty filled in; validates ids exist. */
async function resolveScope(db: DbOrTx, s: ScopeIn) {
  if (s.type === 'university') return { scopeType: 'university' as const, facultyId: null, departmentId: null }
  if (s.type === 'faculty') {
    if (!s.facultyId) throw new AppError('VALIDATION_FAILED', 'Faculty is required', { field: 'scope.facultyId' })
    const [f] = await db.select().from(faculties).where(eq(faculties.id, s.facultyId))
    if (!f) throw notFound('Faculty')
    return { scopeType: 'faculty' as const, facultyId: f.id, departmentId: null }
  }
  if (!s.departmentId)
    throw new AppError('VALIDATION_FAILED', 'Department is required', { field: 'scope.departmentId' })
  const [d] = await db.select().from(departments).where(eq(departments.id, s.departmentId))
  if (!d) throw notFound('Department')
  return { scopeType: 'department' as const, facultyId: d.facultyId, departmentId: d.id }
}

async function userScope(db: DbOrTx, userId: string) {
  const [s] = await db
    .select({
      scopeType: staffScopes.scopeType,
      facultyId: staffScopes.facultyId,
      departmentId: staffScopes.departmentId,
      depFaculty: departments.facultyId,
    })
    .from(staffScopes)
    .leftJoin(departments, eq(departments.id, staffScopes.departmentId))
    .where(eq(staffScopes.userId, userId))
  return s ? { scopeType: s.scopeType, facultyId: s.facultyId ?? s.depFaculty, departmentId: s.departmentId } : null
}

async function assertManage(ctx: Ctx, actor: Actor, targetId: string) {
  const [t] = await ctx.db.select().from(users).where(eq(users.id, targetId))
  if (!t || t.role === 'candidate') throw notFound('User')
  if (t.id === actor.id) throw forbidden('You cannot change your own account here')
  const scope = await userScope(ctx.db, t.id)
  if (!scope || !canManageUser(actor, t.role, scope)) throw forbidden()
  return { target: t, scope }
}

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  app.get(
    '/users',
    {
      onRequest: app.guard('users.manage'),
      schema: {
        querystring: z.object({
          q: z.string().max(100).optional(),
          role: z.enum(['admin', 'dean', 'dept_head', 'faculty_member']).optional(),
        }),
      },
    },
    async (req) => {
      const f = scopeFilter(req.actor!, 'users.manage')
      const conds = [ne(users.role, 'candidate'), ne(users.email, 'seed-bot@system.invalid')]
      if (req.query.role) conds.push(eq(users.role, req.query.role))
      if (req.query.q) conds.push(or(ilike(users.name, `%${req.query.q}%`), ilike(users.email, `%${req.query.q}%`))!)
      const rows = await ctx.db
        .select({ u: users, s: staffScopes, depFaculty: departments.facultyId })
        .from(users)
        .leftJoin(staffScopes, eq(staffScopes.userId, users.id))
        .leftJoin(departments, eq(departments.id, staffScopes.departmentId))
        .where(and(...conds))
        .orderBy(desc(users.createdAt))
        .limit(500)
      const visible = rows.filter((r) => {
        if (f.kind === 'all') return true
        const fac = r.s?.facultyId ?? r.depFaculty
        if (f.kind === 'faculty') return !!fac && f.facultyIds.includes(fac)
        if (f.kind === 'department') return !!r.s?.departmentId && f.departmentIds.includes(r.s.departmentId)
        return false
      })
      return ok(
        visible.map((r) => ({
          id: r.u.id,
          email: r.u.email,
          name: r.u.name,
          role: r.u.role,
          status: r.u.status,
          totpEnabled: r.u.totpEnabled,
          lastLoginAt: iso(r.u.lastLoginAt),
          scopes: r.s
            ? [
                {
                  type: r.s.scopeType,
                  facultyId: r.s.facultyId ?? r.depFaculty ?? null,
                  departmentId: r.s.departmentId,
                },
              ]
            : [],
        })),
        { assignableRoles: assignableRoles(req.actor!) },
      )
    },
  )

  // F-AUTH-07 — role + scope fixed by the inviter.
  app.post(
    '/invitations',
    {
      onRequest: app.guard('users.manage'),
      schema: { body: inviteBody },
      config: { rateLimit: { max: 60, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      const b = req.body
      const scope = await resolveScope(ctx.db, b.scope)
      if (!canManageUser(req.actor!, b.role as Role, scope))
        throw forbidden('You cannot invite that role in that scope')
      const [exists] = await ctx.db.select({ id: users.id }).from(users).where(eq(users.email, b.email))
      if (exists) throw new AppError('CONFLICT', 'An account with this email already exists')
      const token = randomToken(32)
      const inv = await ctx.db.transaction(async (tx) => {
        await tx
          .update(invitations)
          .set({ revokedAt: new Date() })
          .where(and(eq(invitations.email, b.email), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
        const [inv] = await tx
          .insert(invitations)
          .values({
            email: b.email,
            name: b.name,
            role: b.role,
            scope: { type: scope.scopeType, facultyId: scope.facultyId, departmentId: scope.departmentId },
            invitedBy: req.actor!.id,
            tokenHash: sha256(token),
            expiresAt: new Date(Date.now() + INVITE_TTL_MS),
          })
          .returning()
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'invitation.create',
          entity: 'invitation',
          entityId: inv!.id,
          diff: { email: b.email, role: b.role, scope },
          ip: req.ip,
        })
        await enqueueEmail(ctx, tx, {
          to: b.email,
          template: 'invite',
          data: {
            name: b.name,
            role: b.role,
            url: `${ctx.config.APP_ORIGIN_CONSOLE}/accept-invite?token=${token}`,
            hours: 72,
          },
        })
        return inv!
      })
      return reply.status(201).send(
        ok({
          id: inv.id,
          email: inv.email,
          role: inv.role,
          expiresAt: inv.expiresAt.toISOString(),
          ...(ctx.config.isProd ? {} : { devToken: token }),
        }),
      )
    },
  )

  app.get('/invitations', { onRequest: app.guard('users.manage') }, async (req) => {
    const conds = [isNull(invitations.acceptedAt), isNull(invitations.revokedAt), gt(invitations.expiresAt, new Date())]
    if (req.actor!.role !== 'admin') conds.push(eq(invitations.invitedBy, req.actor!.id))
    const rows = await ctx.db
      .select()
      .from(invitations)
      .where(and(...conds))
      .orderBy(desc(invitations.createdAt))
    return ok(
      rows.map((r) => ({
        id: r.id,
        email: r.email,
        name: r.name,
        role: r.role,
        scope: r.scope,
        expiresAt: r.expiresAt.toISOString(),
      })),
    )
  })

  app.delete(
    '/invitations/:id',
    { onRequest: app.guard('users.manage'), schema: { params: z.object({ id: z.uuid() }) } },
    async (req) => {
      const [inv] = await ctx.db.select().from(invitations).where(eq(invitations.id, req.params.id))
      if (!inv) throw notFound('Invitation')
      if (req.actor!.role !== 'admin' && inv.invitedBy !== req.actor!.id) throw forbidden()
      await ctx.db.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, inv.id))
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'invitation.revoke',
        entity: 'invitation',
        entityId: inv.id,
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )

  async function findInvite(token: string) {
    const [inv] = await ctx.db
      .select()
      .from(invitations)
      .where(eq(invitations.tokenHash, sha256(token)))
    if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date())
      throw new AppError('NOT_FOUND', 'This invitation is invalid or has expired')
    return inv
  }

  app.get(
    '/invitations/:token',
    {
      schema: { params: z.object({ token: z.string().min(20).max(100) }) },
      config: { rateLimit: { max: 30, timeWindow: '1 minute' } },
    },
    async (req) => {
      const inv = await findInvite(req.params.token)
      return ok({ email: inv.email, name: inv.name, role: inv.role, expiresAt: inv.expiresAt.toISOString() })
    },
  )

  app.post(
    '/invitations/:token/accept',
    {
      schema: { params: z.object({ token: z.string().min(20).max(100) }), body: acceptInviteBody },
      config: { rateLimit: { max: 10, timeWindow: '10 minutes' } },
    },
    async (req) => {
      const inv = await findInvite(req.params.token)
      const s = passwordStrength(req.body.password, [inv.email, inv.name])
      if (s.score < 3)
        throw new AppError('VALIDATION_FAILED', 'Password is too weak', { field: 'password', warning: s.warning })
      const passwordHash = await hashPassword(req.body.password)
      await ctx.db.transaction(async (tx) => {
        const claimed = await tx
          .update(invitations)
          .set({ acceptedAt: new Date() })
          .where(and(eq(invitations.id, inv.id), isNull(invitations.acceptedAt)))
          .returning({ id: invitations.id })
        if (claimed.length === 0) throw new AppError('CONFLICT', 'Invitation already used')
        const [u] = await tx
          .insert(users)
          .values({
            email: inv.email,
            name: req.body.name ?? inv.name,
            passwordHash,
            role: inv.role,
            emailVerifiedAt: new Date(),
          })
          .returning()
        await tx.insert(staffScopes).values({
          userId: u!.id,
          scopeType: inv.scope.type,
          facultyId: inv.scope.type === 'faculty' ? inv.scope.facultyId : null,
          departmentId: inv.scope.departmentId ?? null,
        })
        await writeAudit(tx, {
          actorId: u!.id,
          action: 'invitation.accept',
          entity: 'user',
          entityId: u!.id,
          diff: { role: inv.role },
          ip: req.ip,
        })
      })
      return ok({ ok: true, email: inv.email })
    },
  )

  // F-AD-01
  app.patch(
    '/users/:id',
    { onRequest: app.guard('users.manage'), schema: { params: z.object({ id: z.uuid() }), body: updateUserBody } },
    async (req) => {
      const { target, scope } = await assertManage(ctx, req.actor!, req.params.id)
      const b = req.body
      const newRole = (b.role ?? target.role) as Role
      const newScope = b.scope ? await resolveScope(ctx.db, b.scope) : scope
      if (!canManageUser(req.actor!, newRole, newScope)) throw forbidden('You cannot assign that role in that scope')
      await ctx.db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({ ...(b.name ? { name: b.name } : {}), role: newRole, ...(b.status ? { status: b.status } : {}) })
          .where(eq(users.id, target.id))
        if (b.scope || b.role) {
          await tx.delete(staffScopes).where(eq(staffScopes.userId, target.id))
          await tx.insert(staffScopes).values({
            userId: target.id,
            scopeType: newScope.scopeType,
            facultyId: newScope.scopeType === 'faculty' ? newScope.facultyId : null,
            departmentId: newScope.departmentId,
          })
        }
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'user.update',
          entity: 'user',
          entityId: target.id,
          diff: {
            before: { role: target.role, scope, status: target.status },
            after: { role: newRole, scope: newScope, status: b.status ?? target.status },
          },
          ip: req.ip,
        })
      })
      if (b.status === 'disabled') await revokeAllForUser(ctx, target.id)
      await invalidateActor(ctx, target.id)
      return ok({ ok: true })
    },
  )

  const action = (path: string, fn: (id: string) => Promise<void>, auditAction: string) =>
    app.post(
      path,
      { onRequest: app.guard('users.manage'), schema: { params: z.object({ id: z.uuid() }) } },
      async (req) => {
        const { target } = await assertManage(ctx, req.actor!, req.params.id)
        await fn(target.id)
        await writeAudit(ctx.db, {
          actorId: req.actor!.id,
          action: auditAction,
          entity: 'user',
          entityId: target.id,
          ip: req.ip,
        })
        await invalidateActor(ctx, target.id)
        return ok({ ok: true })
      },
    )

  action(
    '/users/:id/disable',
    async (id) => {
      await ctx.db.update(users).set({ status: 'disabled' }).where(eq(users.id, id))
      await revokeAllForUser(ctx, id)
    },
    'user.disable',
  )
  action(
    '/users/:id/enable',
    async (id) => {
      await ctx.db.update(users).set({ status: 'active' }).where(eq(users.id, id))
    },
    'user.enable',
  )
  action(
    '/users/:id/reset-2fa',
    async (id) => {
      await ctx.db
        .update(users)
        .set({ totpEnabled: false, totpSecretEnc: null, recoveryCodes: [] })
        .where(eq(users.id, id))
      await revokeAllForUser(ctx, id)
    },
    'user.reset_2fa',
  )
  action('/users/:id/force-logout', (id) => revokeAllForUser(ctx, id), 'user.force_logout')

  void inArray
  void sql
}
export default routes

import fp from 'fastify-plugin'
import type { FastifyReply, FastifyRequest } from 'fastify'
import { departments, eq, staffScopes, users } from '@diu/db'
import { authorize, type Action, type Actor, type ResourceRef } from '@diu/domain'
import type { Ctx } from '../core/context'
import type { AccessClaims } from '../lib/jwt'
import { forbidden, unauthenticated } from '../lib/errors'

declare module 'fastify' {
  interface FastifyRequest {
    actor: Actor | null
    claims: AccessClaims | null
  }
  interface FastifyInstance {
    ctx: Ctx
    authenticate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>
    requireStaff: (req: FastifyRequest, reply: FastifyReply) => Promise<void>
    requireCandidate: (req: FastifyRequest, reply: FastifyReply) => Promise<void>
    guard: (action: Action) => (req: FastifyRequest, reply: FastifyReply) => Promise<void>
  }
}

const actorKey = (id: string) => `diu:actor:${id}`

export async function loadActor(ctx: Ctx, userId: string): Promise<Actor | null> {
  const cached = await ctx.redis.get(actorKey(userId))
  if (cached) return JSON.parse(cached) as Actor
  const [u] = await ctx.db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
  if (!u || u.status !== 'active') return null
  const scopes =
    u.role === 'candidate'
      ? []
      : (
          await ctx.db
            .select({
              type: staffScopes.scopeType,
              facultyId: staffScopes.facultyId,
              departmentId: staffScopes.departmentId,
              depFaculty: departments.facultyId,
            })
            .from(staffScopes)
            .leftJoin(departments, eq(departments.id, staffScopes.departmentId))
            .where(eq(staffScopes.userId, userId))
        ).map((s) => ({ type: s.type, facultyId: s.facultyId ?? s.depFaculty ?? null, departmentId: s.departmentId }))
  const actor: Actor = { id: u.id, role: u.role, scopes }
  await ctx.redis.set(actorKey(userId), JSON.stringify(actor), 'EX', 30)
  return actor
}

export const invalidateActor = (ctx: Ctx, userId: string) => ctx.redis.del(actorKey(userId))

/** Throws FORBIDDEN unless `authorize` passes. Use inside services with a concrete resource. */
export function assertCan(actor: Actor | null, action: Action, resource?: ResourceRef) {
  if (!actor) throw unauthenticated()
  if (!authorize(actor, action, resource)) throw forbidden()
}

export default fp(async (app) => {
  app.decorateRequest('actor', null)
  app.decorateRequest('claims', null)

  const authenticate = async (req: FastifyRequest) => {
    const h = req.headers.authorization
    if (!h?.startsWith('Bearer ')) throw unauthenticated()
    const claims = await app.ctx.jwt.verify<AccessClaims>(h.slice(7), 'access')
    if (!claims) throw unauthenticated('Session expired, please sign in again')
    const actor = await loadActor(app.ctx, claims.sub)
    if (!actor) throw unauthenticated()
    req.claims = claims
    req.actor = actor
  }
  app.decorate('authenticate', authenticate)
  app.decorate('requireStaff', async (req: FastifyRequest) => {
    await authenticate(req)
    if (req.actor!.role === 'candidate') throw forbidden()
  })
  app.decorate('requireCandidate', async (req: FastifyRequest) => {
    await authenticate(req)
    if (req.actor!.role !== 'candidate') throw forbidden()
  })
  app.decorate('guard', (action: Action) => async (req: FastifyRequest) => {
    await authenticate(req)
    assertCan(req.actor, action)
  })
})

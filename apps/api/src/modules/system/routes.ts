import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { and, auditLogs, desc, eq, lt, settings, sql, users } from '@diu/db'
import { writeAudit } from '../../core/audit'
import { verifyAuditWithAnchors } from '../../core/anchors'
import { enqueueEmail } from '../../core/email'
import { ok } from '../../lib/http'
import { smtpWorks } from '../../lib/smtp'

const SETTING_KEYS = ['general', 'results', 'email'] as const

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  // F-AD-03 (MVP subset: branding, result notice, email options; AI provider settings arrive in P3).
  app.get(
    '/settings/:key',
    { onRequest: app.guard('settings.manage'), schema: { params: z.object({ key: z.enum(SETTING_KEYS) }) } },
    async (req) => {
      const [s] = await ctx.db
        .select({ value: settings.value, updatedAt: settings.updatedAt })
        .from(settings)
        .where(eq(settings.key, req.params.key))
      return ok(s ?? { value: {}, updatedAt: null })
    },
  )
  app.put(
    '/settings/:key',
    {
      onRequest: app.guard('settings.manage'),
      schema: {
        params: z.object({ key: z.enum(SETTING_KEYS) }),
        body: z.record(z.string(), z.union([z.string().max(2000), z.number(), z.boolean()])),
      },
    },
    async (req) => {
      await ctx.db
        .insert(settings)
        .values({ key: req.params.key, value: req.body })
        .onConflictDoUpdate({ target: settings.key, set: { value: req.body, updatedAt: new Date() } })
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'settings.update',
        entity: 'settings',
        entityId: req.params.key,
        diff: req.body,
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )
  app.post(
    '/settings/smtp/test',
    { onRequest: app.guard('settings.manage'), schema: { body: z.object({ to: z.email() }) } },
    async (req) => {
      const check = await smtpWorks(ctx.config)
      if (check.ok) await enqueueEmail(ctx, ctx.db, { to: req.body.to, template: 'smtp_test', data: {} })
      return ok(check)
    },
  )

  // F-AD-04
  app.get(
    '/audit',
    {
      onRequest: app.guard('audit.view'),
      schema: {
        querystring: z.object({
          entity: z.string().max(40).optional(),
          entityId: z.string().max(64).optional(),
          actorId: z.uuid().optional(),
          before: z.coerce.number().int().optional(),
          limit: z.coerce.number().int().min(1).max(200).default(50),
        }),
      },
    },
    async (req) => {
      const q = req.query
      const conds = [
        q.entity ? eq(auditLogs.entity, q.entity) : undefined,
        q.entityId ? eq(auditLogs.entityId, q.entityId) : undefined,
        q.actorId ? eq(auditLogs.actorId, q.actorId) : undefined,
        q.before ? lt(auditLogs.id, q.before) : undefined,
      ]
      const rows = await ctx.db
        .select({ a: auditLogs, actor: users.name, actorEmail: users.email })
        .from(auditLogs)
        .leftJoin(users, eq(users.id, auditLogs.actorId))
        .where(and(...conds))
        .orderBy(desc(auditLogs.id))
        .limit(q.limit)
      return ok(
        rows.map((r) => ({
          id: r.a.id,
          at: r.a.at.toISOString(),
          actor: r.actor ?? 'system',
          actorEmail: r.actorEmail,
          action: r.a.action,
          entity: r.a.entity,
          entityId: r.a.entityId,
          diff: r.a.diff,
          ip: r.a.ip,
          hash: r.a.hash,
        })),
        { nextBefore: rows.length === q.limit ? rows.at(-1)!.a.id : null },
      )
    },
  )
  app.get('/audit/verify', { onRequest: app.guard('audit.view') }, async () => ok(await verifyAuditWithAnchors(ctx)))

  // F-AD-05
  app.get('/system/health', { onRequest: app.guard('settings.manage') }, async () => {
    const [db, valkey, workerHb, emailCounts, releaseCounts] = await Promise.all([
      ctx.db
        .execute(sql`select 1`)
        .then(() => true)
        .catch(() => false),
      ctx.redis
        .ping()
        .then((r) => r === 'PONG')
        .catch(() => false),
      ctx.redis.get('diu:worker:heartbeat'),
      ctx.queues.email.getJobCounts('waiting', 'active', 'delayed', 'failed'),
      ctx.queues.release.getJobCounts('waiting', 'active', 'delayed', 'failed'),
    ])
    const lastBackup = await ctx.redis.get('diu:backup:last')
    return ok({
      api: true,
      database: db,
      valkey,
      worker: workerHb
        ? { lastSeen: new Date(Number(workerHb)).toISOString(), ok: Date.now() - Number(workerHb) < 30_000 }
        : { lastSeen: null, ok: false },
      queues: { email: emailCounts, release: releaseCounts },
      activeSessions: await ctx.redis.zcard('diu:sess:active'),
      lastBackup,
      storage: ctx.storage.enabled,
      replica: JSON.parse((await ctx.redis.get('diu:replica:health')) ?? 'null') ?? {
        configured: !!process.env.REPLICA_DATABASE_URL,
      },
    })
  })
}
export default routes

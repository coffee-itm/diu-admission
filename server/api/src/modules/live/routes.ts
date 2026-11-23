import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { and, candidateProfiles, departments, eq, exams, programs, registrations, sessions, sql, users } from '@diu/db'
import { DEADLINE_GRACE_MS, riskLevel, riskScore, resolvePolicy, type ViolationPolicy } from '@diu/domain'
import { liveAllowReconnectBody, liveExtendBody, liveTerminateBody, liveWarnBody } from '@diu/schemas'
import { writeAudit } from '../../core/audit'
import { allowReconnectAll, finalizeSession } from '../../core/finalize'
import { K } from '../../core/keys'
import { withSessionLock } from '../../core/sessionLock'
import { appendEvent, ensureHot, publishToConsole, publishToSession } from '../../core/sessions'
import { AppError, notFound } from '../../lib/errors'
import { ok } from '../../lib/http'
import { programScope } from '../../lib/scope'
import { assertCan } from '../../plugins/auth'

const idParam = z.object({ id: z.uuid() })

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  // F-LC-01 / F-LC-04
  app.get(
    '/live/exams/:id/sessions',
    { onRequest: app.guard('live.view'), schema: { params: idParam } },
    async (req) => {
      const [exam] = await ctx.db.select().from(exams).where(eq(exams.id, req.params.id))
      if (!exam) throw notFound('Exam')
      const scope = programScope(req.actor!, 'live.view')
      const rows = await ctx.db
        .select({ s: sessions, name: candidateProfiles.fullName, email: users.email, programCode: programs.code })
        .from(sessions)
        .innerJoin(users, eq(users.id, sessions.candidateId))
        .innerJoin(candidateProfiles, eq(candidateProfiles.userId, sessions.candidateId))
        .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
        .innerJoin(departments, eq(departments.id, programs.departmentId))
        .where(and(eq(sessions.examId, exam.id), scope))
      const policy = resolvePolicy(exam.violationPolicy as Partial<ViolationPolicy>)
      const pipe = ctx.redis.pipeline()
      for (const r of rows) {
        pipe.hgetall(K.meta(r.s.id))
        pipe.hvals(K.answers(r.s.id))
        pipe.hgetall(K.counts(r.s.id))
      }
      const hot = rows.length ? ((await pipe.exec()) ?? []) : []
      const now = Date.now()
      const list = rows.map((r, i) => {
        const meta = (hot[i * 3]?.[1] ?? {}) as Record<string, string>
        const vals = (hot[i * 3 + 1]?.[1] ?? []) as string[]
        const countsRaw = (hot[i * 3 + 2]?.[1] ?? {}) as Record<string, string>
        const counts = Object.keys(countsRaw).length
          ? Object.fromEntries(Object.entries(countsRaw).map(([k, v]) => [k, Number(v)]))
          : (r.s.violationCounts as Record<string, number>)
        const active = r.s.status === 'active'
        const answered = vals.length ? vals.filter((v) => (JSON.parse(v) as { o: string | null }).o).length : 0
        const score = riskScore(counts, policy)
        const deadline = meta.deadline ? Number(meta.deadline) : r.s.deadlineAt.getTime()
        return {
          sessionId: r.s.id,
          candidateName: r.name,
          email: r.email,
          programCode: r.programCode,
          status: active ? (meta.offline === '1' ? 'offline' : 'online') : r.s.status,
          answered,
          total: (r.s.paper as unknown[]).length,
          timeLeftSec: active ? Math.max(0, Math.round((deadline - now) / 1000)) : 0,
          riskScore: score,
          riskLevel: riskLevel(score),
          violations: Object.values(counts).reduce((a, n) => a + n, 0),
          counts,
          startedAt: r.s.startedAt.toISOString(),
          resumeCount: r.s.resumeCount,
          allowReconnect: false,
        }
      })
      const [{ registered } = { registered: 0 }] = await ctx.db
        .select({ registered: sql<number>`count(*)::int` })
        .from(registrations)
        .innerJoin(candidateProfiles, eq(candidateProfiles.userId, registrations.candidateId))
        .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
        .innerJoin(departments, eq(departments.id, programs.departmentId))
        .where(and(eq(registrations.examId, exam.id), scope))
      const counters = {
        registered,
        started: list.length,
        active: list.filter((x) => x.status === 'online' || x.status === 'offline').length,
        online: list.filter((x) => x.status === 'online').length,
        offline: list.filter((x) => x.status === 'offline').length,
        submitted: list.filter((x) => x.status === 'submitted' || x.status === 'expired').length,
        terminated: list.filter((x) => x.status === 'terminated' || x.status === 'disqualified').length,
      }
      return ok({
        exam: { id: exam.id, title: exam.title, status: exam.status, reconnectLimitSec: exam.reconnectLimitSec },
        counters,
        sessions: list,
      })
    },
  )

  async function activeSession(id: string) {
    const [s] = await ctx.db.select().from(sessions).where(eq(sessions.id, id))
    if (!s) throw notFound('Session')
    if (s.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This session has already ended')
    return s
  }

  // F-LC-03 — every action is audited.
  app.post(
    '/live/sessions/:id/warn',
    { onRequest: app.guard('live.act'), schema: { params: idParam, body: liveWarnBody } },
    async (req) => {
      const s = await activeSession(req.params.id)
      assertCan(req.actor, 'live.act')
      await withSessionLock(ctx, s.id, async () => {
        const meta = await ensureHot(ctx, s.id)
        await appendEvent(ctx, s.id, meta, {
          type: 'staff_warning',
          payload: { by: req.actor!.id, message: req.body.message },
        })
      })
      await publishToSession(ctx, s.id, { t: 'warn', message: req.body.message, level: 'info' })
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'live.warn',
        entity: 'session',
        entityId: s.id,
        diff: { message: req.body.message },
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )

  app.post(
    '/live/sessions/:id/terminate',
    { onRequest: app.guard('live.act'), schema: { params: idParam, body: liveTerminateBody } },
    async (req) => {
      const s = await activeSession(req.params.id)
      const r = await finalizeSession(ctx, s.id, 'terminated', `Terminated by staff: ${req.body.reason}`)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'live.terminate',
        entity: 'session',
        entityId: s.id,
        diff: { reason: req.body.reason, outcome: r.status, already: r.already },
        ip: req.ip,
      })
      return ok(r)
    },
  )

  app.post(
    '/live/sessions/:id/extend',
    { onRequest: app.guard('live.act'), schema: { params: idParam, body: liveExtendBody } },
    async (req) => {
      const s = await activeSession(req.params.id)
      const deadline = await withSessionLock(ctx, s.id, async () => {
        const meta = await ensureHot(ctx, s.id)
        const [upd] = await ctx.db
          .update(sessions)
          .set({
            deadlineAt: sql`${sessions.deadlineAt} + make_interval(mins => ${req.body.minutes})`,
            extendedSec: sql`${sessions.extendedSec} + ${req.body.minutes * 60}`,
          })
          .where(and(eq(sessions.id, s.id), eq(sessions.status, 'active')))
          .returning({ deadlineAt: sessions.deadlineAt })
        if (!upd) throw new AppError('SESSION_TERMINATED', 'This session has already ended')
        const d = upd.deadlineAt
        await ctx.redis.hset(K.meta(s.id), 'deadline', String(d.getTime()))
        await appendEvent(ctx, s.id, meta, {
          type: 'time_extended',
          payload: { by: req.actor!.id, minutes: req.body.minutes, reason: req.body.reason },
        })
        return d
      })
      await publishToSession(ctx, s.id, {
        t: 'time',
        serverTime: new Date().toISOString(),
        deadline: deadline.toISOString(),
      })
      await publishToSession(ctx, s.id, {
        t: 'warn',
        message: `Your time was extended by ${req.body.minutes} minute(s).`,
        level: 'info',
      })
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'live.extend',
        entity: 'session',
        entityId: s.id,
        diff: { minutes: req.body.minutes, reason: req.body.reason, deadline },
        ip: req.ip,
      })
      await publishToConsole(ctx, s.examId, {
        t: 'alert',
        kind: 'extended',
        sessionId: s.id,
        minutes: req.body.minutes,
      })
      return ok({ deadlineAt: deadline.toISOString() })
    },
  )

  app.post(
    '/live/sessions/:id/allow-reconnect',
    { onRequest: app.guard('live.act'), schema: { params: idParam, body: liveAllowReconnectBody } },
    async (req) => {
      const s = await activeSession(req.params.id)
      await ctx.redis.set(K.allow(s.id), '1', 'PXAT', s.deadlineAt.getTime() + DEADLINE_GRACE_MS)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'live.allow_reconnect',
        entity: 'session',
        entityId: s.id,
        diff: { reason: req.body.reason },
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )

  app.post(
    '/live/exams/:id/allow-reconnect-all',
    { onRequest: app.guard('live.act'), schema: { params: idParam, body: liveAllowReconnectBody } },
    async (req) => {
      const n = await allowReconnectAll(ctx, req.params.id)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'live.allow_reconnect_all',
        entity: 'exam',
        entityId: req.params.id,
        diff: { reason: req.body.reason, sessions: n },
        ip: req.ip,
      })
      return ok({ allowed: n })
    },
  )
}
export default routes

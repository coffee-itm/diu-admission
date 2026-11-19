import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { createHash } from 'node:crypto'
import { z } from 'zod'
import { proctorSnapshots } from '@diu/db'
import {
  and,
  asc,
  candidateProfiles,
  departments,
  desc,
  disconnects,
  eq,
  integrityReviews,
  programs,
  results,
  sessionAnswers,
  sessionEvents,
  sessions,
  users,
} from '@diu/db'
import { authorize, canonicalJson, SECTION_NAMES, type SectionCode } from '@diu/domain'
import { integrityReviewBody } from '@diu/schemas'
import { GENESIS_HASH, writeAudit } from '../../core/audit'
import { forbidden, notFound } from '../../lib/errors'
import { ok } from '../../lib/http'
import { programScope } from '../../lib/scope'

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  const base = () =>
    ctx.db
      .select({
        s: sessions,
        name: candidateProfiles.fullName,
        email: users.email,
        programCode: programs.code,
        facultyId: departments.facultyId,
        departmentId: programs.departmentId,
        integrityStatus: results.integrityStatus,
        percentage: results.percentage,
        resultStatus: results.status,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.candidateId))
      .innerJoin(candidateProfiles, eq(candidateProfiles.userId, sessions.candidateId))
      .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
      .innerJoin(departments, eq(departments.id, programs.departmentId))
      .leftJoin(results, eq(results.sessionId, sessions.id))

  app.get(
    '/integrity/sessions',
    {
      onRequest: app.guard('integrity.view'),
      schema: {
        querystring: z.object({
          exam: z.uuid(),
          risk: z.enum(['low', 'medium', 'high']).optional(),
          status: z.string().optional(),
        }),
      },
    },
    async (req) => {
      const conds = [eq(sessions.examId, req.query.exam), programScope(req.actor!, 'integrity.view')]
      if (req.query.risk) conds.push(eq(sessions.riskLevel, req.query.risk))
      if (req.query.status) conds.push(eq(results.integrityStatus, req.query.status))
      const rows = await base()
        .where(and(...conds))
        .orderBy(desc(sessions.riskScore))
        .limit(1000)
      return ok(
        rows.map((r) => ({
          sessionId: r.s.id,
          candidateName: r.name,
          email: r.email,
          programCode: r.programCode,
          status: r.s.status,
          riskScore: Number(r.s.riskScore),
          riskLevel: r.s.riskLevel,
          counts: r.s.violationCounts,
          integrityStatus: r.integrityStatus ?? 'clear',
          terminatedReason: r.s.terminatedReason,
          resumeCount: r.s.resumeCount,
          offlineTotalSec: r.s.offlineTotalSec,
        })),
      )
    },
  )

  app.get(
    '/integrity/sessions/:id',
    { onRequest: app.guard('integrity.view'), schema: { params: z.object({ id: z.uuid() }) } },
    async (req) => {
      const [r] = await base().where(eq(sessions.id, req.params.id))
      if (!r) throw notFound('Session')
      const res = { facultyId: r.facultyId, departmentId: r.departmentId }
      if (!authorize(req.actor!, 'integrity.view', res)) throw forbidden()
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'integrity.view',
        entity: 'session',
        entityId: r.s.id,
        ip: req.ip,
      })
      const events = await ctx.db
        .select()
        .from(sessionEvents)
        .where(eq(sessionEvents.sessionId, r.s.id))
        .orderBy(asc(sessionEvents.id))
      // Verify the per-session hash chain.
      let prev = GENESIS_HASH
      let chainOk = true
      for (const e of events) {
        const h = createHash('sha256')
          .update(
            prev +
              canonicalJson({
                sessionId: e.sessionId,
                type: e.type,
                seq: e.seq,
                clientTs: e.clientTs,
                serverTs: e.serverTs,
                payload: e.payload,
              }),
          )
          .digest('hex')
        if (e.prevHash !== prev || e.hash !== h) {
          chainOk = false
          break
        }
        prev = e.hash
      }
      const dis = await ctx.db
        .select()
        .from(disconnects)
        .where(eq(disconnects.sessionId, r.s.id))
        .orderBy(asc(disconnects.offlineAt))
      const answers = await ctx.db
        .select({
          questionId: sessionAnswers.questionId,
          timeMs: sessionAnswers.timeMs,
          answered: sessionAnswers.optionId,
          flagged: sessionAnswers.flagged,
        })
        .from(sessionAnswers)
        .where(eq(sessionAnswers.sessionId, r.s.id))
      const paper = r.s.paper as Array<{ qid: string; section: string }>
      const reviews = await ctx.db
        .select({
          id: integrityReviews.id,
          decision: integrityReviews.decision,
          binding: integrityReviews.binding,
          note: integrityReviews.note,
          createdAt: integrityReviews.createdAt,
          reviewer: users.name,
        })
        .from(integrityReviews)
        .innerJoin(users, eq(users.id, integrityReviews.reviewerId))
        .where(eq(integrityReviews.sessionId, r.s.id))
        .orderBy(desc(integrityReviews.createdAt))
      return ok({
        sessionId: r.s.id,
        candidateName: r.name,
        email: r.email,
        programCode: r.programCode,
        status: r.s.status,
        startedAt: r.s.startedAt.toISOString(),
        deadlineAt: r.s.deadlineAt.toISOString(),
        submittedAt: r.s.submittedAt?.toISOString() ?? null,
        terminatedReason: r.s.terminatedReason,
        riskScore: Number(r.s.riskScore),
        riskLevel: r.s.riskLevel,
        counts: r.s.violationCounts,
        integrityStatus: r.integrityStatus ?? 'clear',
        percentage: r.percentage,
        ip: r.s.ip,
        userAgent: r.s.userAgent,
        sebVerified: r.s.sebVerified,
        resumeCount: r.s.resumeCount,
        offlineTotalSec: r.s.offlineTotalSec,
        chainOk,
        events: events.map((e) => ({
          id: e.id,
          type: e.type,
          serverTs: e.serverTs.toISOString(),
          clientTs: e.clientTs?.toISOString() ?? null,
          payload: e.payload,
        })),
        disconnects: dis.map((d) => ({
          offlineAt: d.offlineAt.toISOString(),
          onlineAt: d.onlineAt?.toISOString() ?? null,
          serverGapSec: d.serverGapSec,
          clientGapSec: d.clientGapSec,
          decision: d.decision,
        })),
        timePerQuestion: paper.map((p, i) => {
          const a = answers.find((x) => x.questionId === p.qid)
          return {
            index: i + 1,
            section: SECTION_NAMES[p.section as SectionCode] ?? p.section,
            timeMs: a?.timeMs ?? 0,
            answered: !!a?.answered,
            flagged: !!a?.flagged,
          }
        }),
        reviews,
        snapshots: await Promise.all(
          (
            await ctx.db
              .select()
              .from(proctorSnapshots)
              .where(eq(proctorSnapshots.sessionId, r.s.id))
              .orderBy(asc(proctorSnapshots.takenAt))
              .limit(200)
          ).map(async (p) => ({
            takenAt: p.takenAt.toISOString(),
            flags: p.flags,
            url: ctx.storage.enabled ? await ctx.storage.presignGet(p.objectKey, 900) : null,
          })),
        ),
        aiExplanation: JSON.parse((await ctx.redis.get(`diu:ai:explain:${r.s.id}`)) ?? 'null'),
        can: {
          decide: authorize(req.actor!, 'integrity.decide', res),
          recommend: authorize(req.actor!, 'integrity.recommend', res),
        },
      })
    },
  )

  // §12.7 — Deans/Admin decide; Department Heads recommend (non-binding).
  app.post(
    '/integrity/sessions/:id/review',
    {
      onRequest: app.guard('integrity.recommend'),
      schema: { params: z.object({ id: z.uuid() }), body: integrityReviewBody },
    },
    async (req, reply) => {
      const [r] = await base().where(eq(sessions.id, req.params.id))
      if (!r) throw notFound('Session')
      const res = { facultyId: r.facultyId, departmentId: r.departmentId }
      const binding = authorize(req.actor!, 'integrity.decide', res)
      if (!binding && !authorize(req.actor!, 'integrity.recommend', res)) throw forbidden()
      await ctx.db.transaction(async (tx) => {
        await tx.insert(integrityReviews).values({
          sessionId: r.s.id,
          reviewerId: req.actor!.id,
          decision: req.body.decision,
          binding,
          note: req.body.note,
        })
        if (binding) {
          await tx
            .update(results)
            .set({ integrityStatus: req.body.decision, disqualified: req.body.decision === 'disqualified' })
            .where(eq(results.sessionId, r.s.id))
        }
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: binding ? 'integrity.decide' : 'integrity.recommend',
          entity: 'session',
          entityId: r.s.id,
          diff: { decision: req.body.decision, note: req.body.note, previous: r.integrityStatus },
          ip: req.ip,
        })
      })
      return reply.status(201).send(ok({ binding }))
    },
  )
}
export default routes

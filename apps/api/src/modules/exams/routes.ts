import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  and,
  desc,
  eq,
  examSlots,
  exams,
  inArray,
  registrations,
  resultReleases,
  results,
  sessions,
  isNull,
  candidateProfiles,
  programs,
} from '@diu/db'
import { calculateScore, resolveThresholds, STRUCTURAL_EXAM_FIELDS, type Thresholds } from '@diu/domain'
import { examBody, examPatch, patchOf, releaseBody, slotBody } from '@diu/schemas'
import { writeAudit } from '../../core/audit'
import { finalizeSession } from '../../core/finalize'
import {
  executeRelease,
  releaseReport,
  scheduleRelease,
  unscheduleRelease,
  validateReleaseAt,
} from '../../core/release'
import { answerKey, type PaperEntry } from '../../core/sessions'
import { encrypt } from '../../lib/crypto'
import { AppError } from '../../lib/errors'
import { ok } from '../../lib/http'
import { getExam, isLocked, preflight, toExamRows } from './service'
import { sebConfig } from '../../lib/seb'
import { createHash } from 'node:crypto'

const idParam = z.object({ id: z.uuid() })

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  app.get('/exams', { onRequest: app.guard('exam.view') }, async () => {
    const list = await ctx.db.select().from(exams).orderBy(desc(exams.createdAt))
    return ok(await toExamRows(ctx.db, list))
  })

  app.get('/exams/:id', { onRequest: app.guard('exam.view'), schema: { params: idParam } }, async (req) => {
    const [row] = await toExamRows(ctx.db, [await getExam(ctx.db, req.params.id)])
    return ok(row)
  })

  app.post('/exams', { onRequest: app.guard('exam.manage'), schema: { body: examBody } }, async (req, reply) => {
    const b = req.body
    if (new Date(b.regEndAt) <= new Date(b.regStartAt))
      throw new AppError('VALIDATION_FAILED', 'Registration must end after it starts', { field: 'regEndAt' })
    const exam = await ctx.db.transaction(async (tx) => {
      const [e] = await tx
        .insert(exams)
        .values({
          title: b.title,
          regStartAt: new Date(b.regStartAt),
          regEndAt: new Date(b.regEndAt),
          durationMin: b.durationMin,
          sections: b.sections,
          thresholds: b.thresholds as Record<string, number>,
          programOverrides: b.programOverrides as Record<string, Record<string, number>>,
          securityProfile: b.securityProfile,
          violationPolicy: b.violationPolicy as Record<string, unknown>,
          reconnectLimitSec: b.reconnectLimitSec,
          maxTotalOfflineSec: b.maxTotalOfflineSec,
          webcamRequired: b.webcamRequired,
          releaseAt: b.releaseAt ? new Date(b.releaseAt) : null,
          sebConfigKeyEnc: b.sebConfigKey ? encrypt(ctx.config.encryptionKey, b.sebConfigKey) : null,
          renderMode: b.renderMode,
          ipAllowlist: b.ipAllowlist,
          createdBy: req.actor!.id,
        })
        .returning()
      await writeAudit(tx, {
        actorId: req.actor!.id,
        action: 'exam.create',
        entity: 'exam',
        entityId: e!.id,
        diff: { title: b.title },
        ip: req.ip,
      })
      return e!
    })
    const [row] = await toExamRows(ctx.db, [exam])
    return reply.status(201).send(ok(row))
  })

  app.patch(
    '/exams/:id',
    { onRequest: app.guard('exam.manage'), schema: { params: idParam, body: examPatch } },
    async (req) => {
      const exam = await getExam(ctx.db, req.params.id)
      const b = req.body
      if (['results_released', 'archived'].includes(exam.status))
        throw new AppError('EXAM_LOCKED', 'This exam is finished')
      const touched = Object.keys(b).filter((k) => (b as Record<string, unknown>)[k] !== undefined)
      // F-EX-04: structural fields lock once any candidate starts.
      if (
        touched.some((k) => (STRUCTURAL_EXAM_FIELDS as readonly string[]).includes(k)) &&
        (await isLocked(ctx.db, exam.id))
      )
        throw new AppError('EXAM_LOCKED', 'Candidates have started — structural settings are locked', {
          fields: touched.filter((k) => (STRUCTURAL_EXAM_FIELDS as readonly string[]).includes(k)),
        })
      const releaseAt = b.releaseAt === undefined ? undefined : b.releaseAt ? new Date(b.releaseAt) : null
      if (releaseAt) await validateReleaseAt(ctx, exam.id, releaseAt)
      const [updated] = await ctx.db.transaction(async (tx) => {
        const rows = await tx
          .update(exams)
          .set({
            ...(b.title !== undefined ? { title: b.title } : {}),
            ...(b.regStartAt ? { regStartAt: new Date(b.regStartAt) } : {}),
            ...(b.regEndAt ? { regEndAt: new Date(b.regEndAt) } : {}),
            ...(b.durationMin !== undefined ? { durationMin: b.durationMin } : {}),
            ...(b.sections ? { sections: b.sections } : {}),
            ...(b.thresholds ? { thresholds: b.thresholds as Record<string, number> } : {}),
            ...(b.programOverrides
              ? { programOverrides: b.programOverrides as Record<string, Record<string, number>> }
              : {}),
            ...(b.securityProfile ? { securityProfile: b.securityProfile } : {}),
            ...(b.violationPolicy ? { violationPolicy: b.violationPolicy as Record<string, unknown> } : {}),
            ...(b.reconnectLimitSec !== undefined ? { reconnectLimitSec: b.reconnectLimitSec } : {}),
            ...(b.maxTotalOfflineSec !== undefined ? { maxTotalOfflineSec: b.maxTotalOfflineSec } : {}),
            ...(b.webcamRequired !== undefined ? { webcamRequired: b.webcamRequired } : {}),
            ...(releaseAt !== undefined ? { releaseAt } : {}),
            ...(b.sebConfigKey ? { sebConfigKeyEnc: encrypt(ctx.config.encryptionKey, b.sebConfigKey) } : {}),
            ...(b.renderMode ? { renderMode: b.renderMode } : {}),
            ...(b.ipAllowlist ? { ipAllowlist: b.ipAllowlist } : {}),
          })
          .where(eq(exams.id, exam.id))
          .returning()
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'exam.update',
          entity: 'exam',
          entityId: exam.id,
          diff: { fields: touched.map((k) => (k === 'sebConfigKey' ? 'sebConfigKey(redacted)' : k)) },
          ip: req.ip,
        })
        return rows
      })
      if (releaseAt !== undefined && exam.status !== 'draft') {
        if (releaseAt) await scheduleRelease(ctx, exam.id, releaseAt)
        else await unscheduleRelease(ctx, exam.id)
      }
      const [row] = await toExamRows(ctx.db, [updated!])
      return ok(row)
    },
  )

  // F-EX-08 — slots
  app.post(
    '/exams/:id/slots',
    { onRequest: app.guard('exam.manage'), schema: { params: idParam, body: slotBody } },
    async (req, reply) => {
      const exam = await getExam(ctx.db, req.params.id)
      if (['closed', 'results_released', 'archived'].includes(exam.status))
        throw new AppError('EXAM_LOCKED', 'This exam is closed')
      const startAt = new Date(req.body.startAt)
      const endAt = new Date(req.body.endAt)
      if (endAt <= startAt) throw new AppError('VALIDATION_FAILED', 'Slot must end after it starts', { field: 'endAt' })
      const [slot] = await ctx.db
        .insert(examSlots)
        .values({ examId: exam.id, startAt, endAt, capacity: req.body.capacity, location: req.body.location })
        .returning()
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.slot_create',
        entity: 'exam',
        entityId: exam.id,
        diff: { slotId: slot!.id },
        ip: req.ip,
      })
      return reply.status(201).send(ok(slot))
    },
  )

  app.patch(
    '/exams/:id/slots/:slotId',
    {
      onRequest: app.guard('exam.manage'),
      schema: { params: idParam.extend({ slotId: z.uuid() }), body: patchOf(slotBody) },
    },
    async (req) => {
      const [slot] = await ctx.db
        .select()
        .from(examSlots)
        .where(and(eq(examSlots.id, req.params.slotId), eq(examSlots.examId, req.params.id)))
      if (!slot) throw new AppError('NOT_FOUND', 'Slot not found')
      const [started] = await ctx.db
        .select({ id: sessions.id })
        .from(sessions)
        .innerJoin(registrations, eq(registrations.id, sessions.registrationId))
        .where(eq(registrations.slotId, slot.id))
        .limit(1)
      if (started && (req.body.startAt || req.body.endAt))
        throw new AppError('EXAM_LOCKED', 'Candidates have started in this slot')
      const [row] = await ctx.db
        .update(examSlots)
        .set({
          ...(req.body.startAt ? { startAt: new Date(req.body.startAt) } : {}),
          ...(req.body.endAt ? { endAt: new Date(req.body.endAt) } : {}),
          ...(req.body.capacity !== undefined ? { capacity: req.body.capacity } : {}),
          ...(req.body.location !== undefined ? { location: req.body.location } : {}),
        })
        .where(eq(examSlots.id, slot.id))
        .returning()
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.slot_update',
        entity: 'exam',
        entityId: req.params.id,
        diff: { slotId: slot.id },
        ip: req.ip,
      })
      return ok(row)
    },
  )

  app.delete(
    '/exams/:id/slots/:slotId',
    { onRequest: app.guard('exam.manage'), schema: { params: idParam.extend({ slotId: z.uuid() }) } },
    async (req) => {
      const [reg] = await ctx.db
        .select({ id: registrations.id })
        .from(registrations)
        .where(eq(registrations.slotId, req.params.slotId))
        .limit(1)
      if (reg) throw new AppError('CONFLICT', 'Candidates are registered in this slot')
      await ctx.db
        .delete(examSlots)
        .where(and(eq(examSlots.id, req.params.slotId), eq(examSlots.examId, req.params.id)))
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.slot_delete',
        entity: 'exam',
        entityId: req.params.id,
        diff: { slotId: req.params.slotId },
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )

  app.post('/exams/:id/preflight', { onRequest: app.guard('exam.manage'), schema: { params: idParam } }, async (req) =>
    ok(await preflight(ctx, await getExam(ctx.db, req.params.id))),
  )

  app.post('/exams/:id/publish', { onRequest: app.guard('exam.manage'), schema: { params: idParam } }, async (req) => {
    const exam = await getExam(ctx.db, req.params.id)
    if (exam.status !== 'draft') throw new AppError('INVALID_TRANSITION', 'Only draft exams can be published')
    const report = await preflight(ctx, exam)
    if (!report.ok) throw new AppError('CONFLICT', 'Pre-flight check failed', report)
    await ctx.db.transaction(async (tx) => {
      await tx.update(exams).set({ status: 'scheduled' }).where(eq(exams.id, exam.id))
      if (exam.releaseAt) await tx.insert(resultReleases).values({ examId: exam.id, scheduledAt: exam.releaseAt })
      await writeAudit(tx, {
        actorId: req.actor!.id,
        action: 'exam.publish',
        entity: 'exam',
        entityId: exam.id,
        ip: req.ip,
      })
    })
    if (exam.releaseAt) await scheduleRelease(ctx, exam.id, exam.releaseAt)
    return ok({ status: 'scheduled' })
  })

  app.post(
    '/exams/:id/close',
    {
      onRequest: app.guard('exam.manage'),
      schema: { params: idParam, body: z.object({ force: z.boolean().default(false) }).default({ force: false }) },
    },
    async (req) => {
      const exam = await getExam(ctx.db, req.params.id)
      if (!['scheduled', 'live'].includes(exam.status))
        throw new AppError('INVALID_TRANSITION', 'Only scheduled or live exams can be closed')
      const active = await ctx.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(eq(sessions.examId, exam.id), eq(sessions.status, 'active')))
      if (active.length && !req.body.force)
        throw new AppError('CONFLICT', `${active.length} candidates are still writing`, { active: active.length })
      // D-13: a session that can't be finalized (lock busy…) keeps the exam open; the audit says what was done, a retry finishes it.
      let finalized = 0
      const outcomes: Record<string, number> = {}
      const failed: Array<{ sessionId: string; code: string }> = []
      for (const s of active) {
        try {
          const r = await finalizeSession(ctx, s.id, 'submitted', 'exam closed by staff')
          outcomes[r.status] = (outcomes[r.status] ?? 0) + 1 // a pending policy decision may win over `submitted` (D-19)
          finalized++
        } catch (err) {
          failed.push({ sessionId: s.id, code: err instanceof AppError ? err.code : 'INTERNAL' })
          if (!(err instanceof AppError)) req.log.error({ err, sessionId: s.id }, 'exam close: finalize failed')
        }
      }
      if (failed.length) {
        await writeAudit(ctx.db, {
          actorId: req.actor!.id,
          action: 'exam.close_partial',
          entity: 'exam',
          entityId: exam.id,
          diff: { finalized, outcomes, failed: failed.length },
          ip: req.ip,
        })
        throw new AppError('CONFLICT', `${failed.length} sessions could not be finalized; retry to finish closing`, {
          finalized,
          failed,
        })
      }
      await ctx.db.update(exams).set({ status: 'closed' }).where(eq(exams.id, exam.id))
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.close',
        entity: 'exam',
        entityId: exam.id,
        diff: { forced: finalized, outcomes },
        ip: req.ip,
      })
      return ok({ status: 'closed' })
    },
  )

  // F-RS-04 / §11.7 — schedule, postpone or reschedule.
  app.get(
    '/exams/:id/release',
    { onRequest: app.guard('release.manage'), schema: { params: idParam } },
    async (req) => {
      const exam = await getExam(ctx.db, req.params.id)
      const history = await ctx.db
        .select()
        .from(resultReleases)
        .where(eq(resultReleases.examId, exam.id))
        .orderBy(desc(resultReleases.createdAt))
      const counts = await ctx.db
        .select({ status: results.status, n: sql<number>`count(*)::int` })
        .from(results)
        .where(eq(results.examId, exam.id))
        .groupBy(results.status)
      return ok({
        releaseAt: exam.releaseAt?.toISOString() ?? null,
        releasedAt: exam.releasedAt?.toISOString() ?? null,
        status: exam.status,
        includeSummary: exam.includeSummaryInEmail,
        history,
        counts,
      })
    },
  )

  app.put(
    '/exams/:id/release',
    {
      onRequest: app.guard('release.manage'),
      config: { idempotent: true },
      schema: { params: idParam, body: releaseBody },
    },
    async (req) => {
      const exam = await getExam(ctx.db, req.params.id)
      if (exam.releasedAt) throw new AppError('CONFLICT', 'Results are already released')
      const at = new Date(req.body.releaseAt)
      await validateReleaseAt(ctx, exam.id, at)
      await ctx.db.transaction(async (tx) => {
        await tx
          .update(exams)
          .set({ releaseAt: at, includeSummaryInEmail: req.body.includeSummary })
          .where(eq(exams.id, exam.id))
        await tx
          .update(resultReleases)
          .set({ status: 'superseded' })
          .where(and(eq(resultReleases.examId, exam.id), isNull(resultReleases.executedAt)))
        await tx.insert(resultReleases).values({ examId: exam.id, scheduledAt: at })
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: exam.releaseAt && at > exam.releaseAt ? 'release.postpone' : 'release.schedule',
          entity: 'exam',
          entityId: exam.id,
          diff: { from: exam.releaseAt, to: at },
          ip: req.ip,
        })
      })
      if (exam.status !== 'draft') await scheduleRelease(ctx, exam.id, at)
      return ok({ releaseAt: at.toISOString() })
    },
  )

  app.post(
    '/exams/:id/release/execute',
    { onRequest: app.guard('release.manage'), config: { idempotent: true }, schema: { params: idParam } },
    async (req) => ok(await executeRelease(ctx, req.params.id, req.actor!.id)),
  )
  app.get(
    '/exams/:id/release/report',
    { onRequest: app.guard('release.manage'), schema: { params: idParam } },
    async (req) => ok(await releaseReport(ctx, req.params.id)),
  )

  // F-RS-04 — recompute after a key fix or threshold change; old values kept in history.
  app.post(
    '/exams/:id/recompute',
    {
      onRequest: app.guard('release.manage'),
      schema: { params: idParam, body: z.object({ reason: z.string().trim().min(3).max(500) }) },
    },
    async (req) => {
      const exam = await getExam(ctx.db, req.params.id)
      // One run per exam, atomic. Advisory-lock namespaces: 7461001 audit chain, 7461002 session chain, 7461003
      // recompute. executeRelease takes 7461003 too (blocking, right after the exam row lock): order is exam row ->
      // 7461003 -> results rows -> 7461001, so a release waits for a running recompute and never deadlocks with it.
      const { total, changed } = await ctx.db.transaction(async (tx) => {
        const [lock] = await tx.execute<{ ok: boolean }>(
          sql`select pg_try_advisory_xact_lock(7461003, hashtext(${exam.id})) as ok`,
        )
        if (!lock?.ok) throw new AppError('CONFLICT', 'A recompute for this exam is already running')
        const rows = await tx
          .select({ r: results, paper: sessions.paper, programCode: programs.code })
          .from(results)
          .innerJoin(sessions, eq(sessions.id, results.sessionId))
          .innerJoin(candidateProfiles, eq(candidateProfiles.userId, results.candidateId))
          .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
          .where(eq(results.examId, exam.id))
        const key = await answerKey(ctx, [...new Set(rows.flatMap((x) => (x.paper as PaperEntry[]).map((q) => q.qid)))])
        // One read for every session's answers (grouped in memory) instead of one query per result.
        const answerRows = await tx.execute<{ session_id: string; question_id: string; option_id: string | null }>(
          sql`select session_id, question_id, option_id from app.session_answers
              where session_id in (select session_id from app.results where exam_id = ${exam.id})`,
        )
        const bySession = new Map<string, Record<string, string | null>>()
        for (const a of answerRows) {
          const m = bySession.get(a.session_id) ?? {}
          m[a.question_id] = a.option_id
          bySession.set(a.session_id, m)
        }
        let changed = 0
        for (const { r, paper, programCode } of rows) {
          const p = paper as PaperEntry[]
          const t = resolveThresholds(
            exam.thresholds as Partial<Thresholds>,
            (exam.programOverrides as Record<string, Partial<Thresholds>>)[programCode],
            (exam.programOverrides as Record<string, Partial<Thresholds>>)[r.programId],
          )
          const s = calculateScore({
            answers: bySession.get(r.sessionId) ?? {},
            questions: p.map((x) => ({
              id: x.qid,
              section: x.section,
              correctOptionId: key.get(x.qid) ?? '',
              optionIds: x.optionOrder,
            })),
            thresholds: t,
            timeTakenSec: r.timeTakenSec,
          })
          if (
            s.percentage !== Number(r.percentage) ||
            s.eligibility !== r.eligibility ||
            s.totalScore !== Number(r.totalScore)
          ) {
            await tx
              .update(results)
              .set({
                sectionScores: s.sectionScores,
                totalScore: s.totalScore,
                percentage: s.percentage,
                eligibility: s.eligibility,
                failedSections: s.failedSections,
                thresholdsUsed: t as unknown as Record<string, number>,
                history: [
                  ...r.history,
                  {
                    at: new Date().toISOString(),
                    by: req.actor!.id,
                    reason: req.body.reason,
                    percentage: r.percentage,
                    eligibility: r.eligibility,
                    totalScore: r.totalScore,
                    sectionScores: r.sectionScores,
                  },
                ],
              })
              .where(eq(results.id, r.id))
            changed++
          }
        }
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'results.recompute',
          entity: 'exam',
          entityId: exam.id,
          diff: { reason: req.body.reason, total: rows.length, changed },
          ip: req.ip,
        })
        return { total: rows.length, changed }
      })
      return ok({ total, changed })
    },
  )

  // §12.3 — SEB config template for LAB exams.
  app.get(
    '/exams/:id/seb-config',
    {
      onRequest: app.guard('exam.security'),
      schema: { params: idParam, querystring: z.object({ quitPassword: z.string().min(6).max(100).optional() }) },
    },
    async (req, reply) => {
      const exam = await getExam(ctx.db, req.params.id)
      const xml = sebConfig({
        startUrl: `${ctx.config.APP_ORIGIN_CANDIDATE}/exam/${exam.id}/precheck`,
        allowedOrigin: ctx.config.APP_ORIGIN_CANDIDATE,
        hashedQuitPassword: req.query.quitPassword
          ? createHash('sha256').update(req.query.quitPassword).digest('hex')
          : undefined,
        examTitle: exam.title,
      })
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.seb_config',
        entity: 'exam',
        entityId: exam.id,
        ip: req.ip,
      })
      reply
        .header('content-type', 'application/seb')
        .header('content-disposition', `attachment; filename="diu-exam-${exam.id.slice(-6)}.seb"`)
      return reply.send(xml)
    },
  )

  // Lab seats (F-EX-05).
  app.get(
    '/exams/:id/registrations',
    {
      onRequest: app.guard('exam.manage'),
      schema: { params: idParam, querystring: z.object({ slot: z.uuid().optional() }) },
    },
    async (req) => {
      const rows = await ctx.db.execute<{
        id: string
        slot_id: string
        seat: string | null
        status: string
        name: string
        email: string
        program: string
      }>(sql`
      select g.id, g.slot_id, g.seat, g.status, cp.full_name as name, u.email, p.code as program
      from app.registrations g join app.users u on u.id = g.candidate_id join app.candidate_profiles cp on cp.user_id = g.candidate_id join app.programs p on p.id = cp.program_id
      where g.exam_id = ${req.params.id} ${req.query.slot ? sql`and g.slot_id = ${req.query.slot}` : sql``}
      order by g.slot_id, g.seat nulls last, cp.full_name limit 5000`)
      return ok(rows)
    },
  )
  app.post(
    '/exams/:id/seats/auto',
    {
      onRequest: app.guard('exam.manage'),
      schema: { params: idParam, body: z.object({ slotId: z.uuid(), prefix: z.string().trim().max(10).default('S') }) },
    },
    async (req) => {
      const r = await ctx.db.execute<{ n: number }>(sql`
      with numbered as (select g.id, row_number() over (order by cp.full_name, g.created_at) as n
        from app.registrations g join app.candidate_profiles cp on cp.user_id = g.candidate_id
        where g.exam_id = ${req.params.id} and g.slot_id = ${req.body.slotId})
      update app.registrations g set seat = ${req.body.prefix} || '-' || lpad(numbered.n::text, 3, '0')
      from numbered where numbered.id = g.id returning 1 as n`)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.seats_auto',
        entity: 'exam',
        entityId: req.params.id,
        diff: { slotId: req.body.slotId, count: r.length },
        ip: req.ip,
      })
      return ok({ assigned: r.length })
    },
  )
  app.patch(
    '/exams/:id/registrations/:regId',
    {
      onRequest: app.guard('exam.manage'),
      schema: {
        params: idParam.extend({ regId: z.uuid() }),
        body: z.object({ seat: z.string().trim().max(20).nullable() }),
      },
    },
    async (req) => {
      await ctx.db
        .update(registrations)
        .set({ seat: req.body.seat })
        .where(and(eq(registrations.id, req.params.regId), eq(registrations.examId, req.params.id)))
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'exam.seat',
        entity: 'exam',
        entityId: req.params.id,
        diff: { regId: req.params.regId, seat: req.body.seat },
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )

  void inArray
}
import { sql } from '@diu/db'
export default routes

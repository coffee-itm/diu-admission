import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  and,
  asc,
  desc,
  eq,
  examSlots,
  exams,
  gt,
  inArray,
  lte,
  or,
  registrations,
  results,
  sessions,
  settings,
  sql,
  users,
} from '@diu/db'
import { SECTION_NAMES, type SectionCode } from '@diu/domain'
import { candidateExam, candidateResult, registerExamBody, type CandidateExam } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import { AppError, notFound } from '../../lib/errors'
import { ok } from '../../lib/http'

const envelope = <T extends z.ZodType>(data: T) => z.object({ data, serverTime: z.string() })
export const DEFAULT_DQ_NOTICE =
  'Your exam was disqualified for an integrity violation. Contact the admissions office if you believe this is a mistake.'

export async function candidateExams(ctx: Ctx, candidateId: string): Promise<CandidateExam[]> {
  const now = new Date()
  const myRegs = await ctx.db.select().from(registrations).where(eq(registrations.candidateId, candidateId))
  const regExamIds = myRegs.map((r) => r.examId)
  const list = await ctx.db
    .select()
    .from(exams)
    .where(
      and(
        inArray(exams.status, ['scheduled', 'live', 'closed', 'results_released']),
        or(
          and(lte(exams.regStartAt, now), gt(exams.regEndAt, now), inArray(exams.status, ['scheduled', 'live'])),
          regExamIds.length ? inArray(exams.id, regExamIds) : undefined,
        ),
      ),
    )
    .orderBy(desc(exams.createdAt))
  if (list.length === 0) return []
  const ids = list.map((e) => e.id)
  const slots = await ctx.db
    .select()
    .from(examSlots)
    .where(inArray(examSlots.examId, ids))
    .orderBy(asc(examSlots.startAt))
  const fill = await ctx.db
    .select({ slotId: registrations.slotId, n: sql<number>`count(*)::int` })
    .from(registrations)
    .where(inArray(registrations.examId, ids))
    .groupBy(registrations.slotId)
  const mySessions = await ctx.db
    .select()
    .from(sessions)
    .where(and(eq(sessions.candidateId, candidateId), inArray(sessions.examId, ids)))
  const myResults = await ctx.db
    .select({ examId: results.examId, status: results.status })
    .from(results)
    .where(eq(results.candidateId, candidateId))
  return list.map((e) => {
    const reg = myRegs.find((r) => r.examId === e.id)
    const s = mySessions.find((x) => x.examId === e.id)
    return {
      id: e.id,
      title: e.title,
      status: e.status,
      regStartAt: e.regStartAt.toISOString(),
      regEndAt: e.regEndAt.toISOString(),
      durationMin: e.durationMin,
      totalQuestions: e.sections.reduce((a, x) => a + x.count, 0),
      securityProfile: e.securityProfile,
      webcamRequired: e.webcamRequired,
      releaseAt: e.releaseAt?.toISOString() ?? null,
      slots: slots
        .filter((x) => x.examId === e.id)
        .map((x) => ({
          id: x.id,
          startAt: x.startAt.toISOString(),
          endAt: x.endAt.toISOString(),
          location: x.location,
          full: (fill.find((f) => f.slotId === x.id)?.n ?? 0) >= x.capacity,
        })),
      registration: reg ? { id: reg.id, slotId: reg.slotId, status: reg.status, seat: reg.seat } : null,
      session: s
        ? {
            id: s.id,
            status: s.status,
            deadlineAt: s.deadlineAt.toISOString(),
            submittedAt: s.submittedAt?.toISOString() ?? null,
          }
        : null,
      resultAvailable: myResults.some((r) => r.examId === e.id && r.status === 'released'),
    }
  })
}

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  app.get(
    '/candidate/exams',
    { onRequest: app.requireCandidate, schema: { response: { 200: envelope(z.array(candidateExam)) } } },
    async (req) => ok(await candidateExams(ctx, req.actor!.id)),
  )
  app.get(
    '/candidate/dashboard',
    {
      onRequest: app.requireCandidate,
      schema: { response: { 200: envelope(z.object({ exams: z.array(candidateExam), emailVerified: z.boolean() })) } },
    },
    async (req) => {
      const [u] = await ctx.db.select({ v: users.emailVerifiedAt }).from(users).where(eq(users.id, req.actor!.id))
      return ok({ exams: await candidateExams(ctx, req.actor!.id), emailVerified: !!u?.v })
    },
  )

  // F-EX-05 — verified email required; one registration per exam; slot capacity enforced under a row lock.
  app.post(
    '/candidate/exams/:id/register',
    { onRequest: app.requireCandidate, schema: { params: z.object({ id: z.uuid() }), body: registerExamBody } },
    async (req, reply) => {
      const [u] = await ctx.db.select().from(users).where(eq(users.id, req.actor!.id))
      if (!u?.emailVerifiedAt) throw new AppError('EMAIL_NOT_VERIFIED', 'Verify your email before registering')
      const [exam] = await ctx.db.select().from(exams).where(eq(exams.id, req.params.id))
      if (!exam || !['scheduled', 'live'].includes(exam.status)) throw notFound('Exam')
      const now = new Date()
      if (now < exam.regStartAt || now >= exam.regEndAt) throw new AppError('EXAM_NOT_OPEN', 'Registration is not open')
      const reg = await ctx.db.transaction(async (tx) => {
        const [slot] = await tx
          .select()
          .from(examSlots)
          .where(and(eq(examSlots.id, req.body.slotId), eq(examSlots.examId, exam.id)))
          .for('update')
        if (!slot) throw notFound('Slot')
        if (slot.startAt <= now) throw new AppError('EXAM_NOT_OPEN', 'This slot has already started')
        const [existing] = await tx
          .select()
          .from(registrations)
          .where(and(eq(registrations.examId, exam.id), eq(registrations.candidateId, u.id)))
        if (existing?.slotId === slot.id) return existing
        const [{ n } = { n: 0 }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(registrations)
          .where(eq(registrations.slotId, slot.id))
        if (n >= slot.capacity) throw new AppError('CONFLICT', 'This slot is full')
        if (existing) {
          const [started] = await tx
            .select({ id: sessions.id })
            .from(sessions)
            .where(eq(sessions.registrationId, existing.id))
          if (started) throw new AppError('ALREADY_ATTEMPTED', 'You have already started this exam')
          const [r] = await tx
            .update(registrations)
            .set({ slotId: slot.id })
            .where(eq(registrations.id, existing.id))
            .returning()
          return r!
        }
        const [r] = await tx
          .insert(registrations)
          .values({ examId: exam.id, slotId: slot.id, candidateId: u.id })
          .returning()
        return r!
      })
      return reply.status(201).send(ok({ id: reg.id, slotId: reg.slotId, status: reg.status }))
    },
  )

  // F-RS-09 + F-RS-02: a withheld result is NEVER returned — 403 RESULT_WITHHELD with only the release time.
  app.get(
    '/candidate/result',
    {
      onRequest: app.requireCandidate,
      schema: { querystring: z.object({ exam: z.uuid().optional() }), response: { 200: envelope(candidateResult) } },
    },
    async (req) => {
      const conds = [eq(results.candidateId, req.actor!.id)]
      if (req.query.exam) conds.push(eq(results.examId, req.query.exam))
      const [row] = await ctx.db
        .select({
          id: results.id,
          status: results.status,
          examId: results.examId,
          title: exams.title,
          releaseAt: exams.releaseAt,
          releasedAt: exams.releasedAt,
        })
        .from(results)
        .innerJoin(exams, eq(exams.id, results.examId))
        .where(and(...conds))
        .orderBy(desc(results.createdAt))
        .limit(1)
      if (!row) throw notFound('Result')
      if (row.status !== 'released' || !row.releasedAt)
        throw new AppError('RESULT_WITHHELD', 'Results have not been published yet', {
          releaseAt: row.releaseAt?.toISOString() ?? null,
        })
      // Only now read the score columns.
      const [r] = await ctx.db
        .select()
        .from(results)
        .where(and(eq(results.id, row.id), eq(results.status, 'released')))
      if (!r)
        throw new AppError('RESULT_WITHHELD', 'Results have not been published yet', {
          releaseAt: row.releaseAt?.toISOString() ?? null,
        })
      if (r.disqualified) {
        const [s] = await ctx.db.select().from(settings).where(eq(settings.key, 'results'))
        const notice =
          (s?.value as { disqualifiedNotice?: string } | undefined)?.disqualifiedNotice ?? DEFAULT_DQ_NOTICE
        return ok({
          examId: row.examId,
          examTitle: row.title,
          releasedAt: row.releasedAt.toISOString(),
          disqualified: true,
          notice,
          totalScore: null,
          totalQuestions: null,
          percentage: null,
          eligibility: null,
          sections: [],
        })
      }
      return ok({
        examId: row.examId,
        examTitle: row.title,
        releasedAt: row.releasedAt.toISOString(),
        disqualified: false,
        notice: null,
        totalScore: Number(r.totalScore),
        totalQuestions: r.totalQuestions,
        percentage: Number(r.percentage),
        eligibility: r.eligibility as 'ELIGIBLE',
        sections: Object.entries(r.sectionScores).map(([code, s]) => ({
          code,
          name: SECTION_NAMES[code as SectionCode] ?? code,
          correct: s.correct,
          total: s.total,
          percent: s.percent,
          failed: r.failedSections.includes(code),
        })),
      })
    },
  )
}
export default routes

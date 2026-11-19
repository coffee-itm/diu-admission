import {
  and,
  asc,
  eq,
  examSlots,
  exams,
  inArray,
  questions,
  registrations,
  sections,
  sessions,
  sql,
  type DbOrTx,
} from '@diu/db'
import { bankCoverage, lastSlotEnd, mixTotal, type Difficulty } from '@diu/domain'
import type { ExamRow, PreflightReport } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import { notFound } from '../../lib/errors'
import { smtpWorks } from '../../lib/smtp'

export type ExamRecord = typeof exams.$inferSelect

export async function getExam(db: DbOrTx, id: string) {
  const [e] = await db.select().from(exams).where(eq(exams.id, id))
  if (!e) throw notFound('Exam')
  return e
}

export async function isLocked(db: DbOrTx, examId: string) {
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(sessions)
    .where(eq(sessions.examId, examId))
  return (r?.n ?? 0) > 0
}

export async function toExamRows(db: DbOrTx, list: ExamRecord[]): Promise<ExamRow[]> {
  if (list.length === 0) return []
  const ids = list.map((e) => e.id)
  const slots = await db.select().from(examSlots).where(inArray(examSlots.examId, ids)).orderBy(asc(examSlots.startAt))
  const regs = await db
    .select({ slotId: registrations.slotId, n: sql<number>`count(*)::int` })
    .from(registrations)
    .where(inArray(registrations.examId, ids))
    .groupBy(registrations.slotId)
  const started = await db
    .select({ examId: sessions.examId, n: sql<number>`count(*)::int` })
    .from(sessions)
    .where(inArray(sessions.examId, ids))
    .groupBy(sessions.examId)
  const regBySlot = new Map(regs.map((r) => [r.slotId, r.n]))
  const startedBy = new Map(started.map((r) => [r.examId, r.n]))
  return list.map((e) => ({
    id: e.id,
    title: e.title,
    status: e.status,
    regStartAt: e.regStartAt.toISOString(),
    regEndAt: e.regEndAt.toISOString(),
    durationMin: e.durationMin,
    sections: e.sections.map((s) => ({
      sectionCode: s.sectionCode,
      count: s.count,
      difficultyMix: {
        easy: s.difficultyMix.easy ?? 0,
        medium: s.difficultyMix.medium ?? 0,
        hard: s.difficultyMix.hard ?? 0,
      },
    })),
    thresholds: e.thresholds,
    programOverrides: e.programOverrides,
    securityProfile: e.securityProfile,
    violationPolicy: e.violationPolicy,
    reconnectLimitSec: e.reconnectLimitSec,
    maxTotalOfflineSec: e.maxTotalOfflineSec,
    webcamRequired: e.webcamRequired,
    releaseAt: e.releaseAt?.toISOString() ?? null,
    releasedAt: e.releasedAt?.toISOString() ?? null,
    locked: (startedBy.get(e.id) ?? 0) > 0,
    hasSebKey: !!e.sebConfigKeyEnc,
    renderMode: e.renderMode as 'text' | 'image',
    ipAllowlist: e.ipAllowlist,
    slots: slots
      .filter((s) => s.examId === e.id)
      .map((s) => ({
        id: s.id,
        startAt: s.startAt.toISOString(),
        endAt: s.endAt.toISOString(),
        capacity: s.capacity,
        location: s.location,
        registered: regBySlot.get(s.id) ?? 0,
      })),
    createdAt: e.createdAt.toISOString(),
  }))
}

export async function approvedCounts(db: DbOrTx) {
  const rows = await db
    .select({ section: sections.code, difficulty: questions.difficulty, n: sql<number>`count(*)::int` })
    .from(questions)
    .innerJoin(sections, eq(sections.id, questions.sectionId))
    .where(eq(questions.status, 'approved'))
    .groupBy(sections.code, questions.difficulty)
  return (section: string, d: Difficulty) => rows.find((r) => r.section === section && r.difficulty === d)?.n ?? 0
}

/** Pre-flight before publishing (F-EX-07). */
export async function preflight(ctx: Ctx, exam: ExamRecord): Promise<PreflightReport> {
  const checks: PreflightReport['checks'] = []
  const add = (id: string, label: string, okv: boolean, level: 'error' | 'warning' | 'info', detail: string) =>
    checks.push({ id, label, ok: okv, level: okv ? 'info' : level, detail })
  const slots = await ctx.db.select().from(examSlots).where(eq(examSlots.examId, exam.id))
  const coverage = bankCoverage(
    exam.sections.map((s) => ({ sectionCode: s.sectionCode, count: s.count, difficultyMix: s.difficultyMix })),
    await approvedCounts(ctx.db),
  )

  add(
    'sections',
    'Sections configured',
    exam.sections.length > 0 && exam.sections.every((s) => mixTotal(s.difficultyMix) === s.count),
    'error',
    `${exam.sections.length} sections, ${exam.sections.reduce((a, s) => a + s.count, 0)} questions`,
  )
  const short = coverage.filter((c) => !c.ok)
  add(
    'bank',
    'Enough approved questions',
    short.length === 0,
    'error',
    short.length
      ? short.map((c) => `${c.section}/${c.difficulty}: need ${c.need}, have ${c.have}`).join('; ')
      : 'Every section/difficulty can be filled',
  )
  const thin = coverage.filter((c) => c.ok && !c.healthy)
  add(
    'bank_health',
    'Bank depth ≥ 10× served (leak protection)',
    thin.length === 0,
    'warning',
    thin.length ? thin.map((c) => `${c.section}/${c.difficulty}: ${c.have} of ${c.target}`).join('; ') : 'Healthy',
  )
  add('slots', 'At least one exam slot', slots.length > 0, 'error', `${slots.length} slot(s)`)
  const tooShort = slots.filter((s) => s.endAt.getTime() - s.startAt.getTime() < exam.durationMin * 60_000)
  add(
    'slot_length',
    'Slots are long enough for the duration',
    tooShort.length === 0,
    'warning',
    tooShort.length
      ? `${tooShort.length} slot(s) shorter than ${exam.durationMin} min — late starters get less time`
      : 'OK',
  )
  const firstStart = slots.length ? Math.min(...slots.map((s) => s.startAt.getTime())) : null
  add(
    'registration',
    'Registration closes before the first slot',
    !firstStart || exam.regEndAt.getTime() <= firstStart,
    'warning',
    firstStart ? `Registration ends ${exam.regEndAt.toISOString()}` : 'No slots yet',
  )
  const last = lastSlotEnd(slots)
  if (exam.releaseAt)
    add(
      'release',
      'Release time after the last slot',
      !!last && exam.releaseAt > last,
      'error',
      last ? `Release ${exam.releaseAt.toISOString()}, last slot ends ${last.toISOString()}` : 'No slots yet',
    )
  else add('release', 'Release time set', false, 'warning', 'Set a release time before the exam ends')
  if (exam.securityProfile === 'LAB')
    add(
      'seb',
      'Safe Exam Browser config key',
      !!exam.sebConfigKeyEnc,
      'error',
      exam.sebConfigKeyEnc ? 'Configured' : 'LAB exams need the SEB Config Key',
    )
  const smtp = await smtpWorks(ctx.config)
  add('smtp', 'Email delivery works', smtp.ok, 'error', smtp.detail)

  return { ok: checks.every((c) => c.ok || c.level !== 'error'), checks, coverage }
}

export { and }

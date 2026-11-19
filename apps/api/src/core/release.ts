import {
  and,
  eq,
  examSlots,
  exams,
  lte,
  notifications,
  resultReleases,
  results,
  sql,
  users,
  inArray,
  isNull,
} from '@diu/db'
import { lastSlotEnd } from '@diu/domain'
import type { Ctx } from './context'
import { refreshAnalytics } from './analytics'
import { writeAudit } from './audit'
import { AppError } from '../lib/errors'
import type { EmailJob } from './email'

const jobId = (examId: string) => `release-${examId}`

/** (Re)schedules the delayed release job (§11.7 step 1). */
export async function scheduleRelease(ctx: Ctx, examId: string, releaseAt: Date) {
  const existing = await ctx.queues.release.getJob(jobId(examId))
  if (existing) await existing.remove().catch(() => undefined)
  await ctx.queues.release.add(
    'releaseResults',
    { examId },
    {
      jobId: jobId(examId),
      delay: Math.max(0, releaseAt.getTime() - Date.now()),
      attempts: 5,
      backoff: { type: 'exponential', delay: 10_000 },
      removeOnComplete: true,
    },
  )
}

export async function unscheduleRelease(ctx: Ctx, examId: string) {
  const existing = await ctx.queues.release.getJob(jobId(examId))
  if (existing) await existing.remove().catch(() => undefined)
}

export async function validateReleaseAt(ctx: Ctx, examId: string, releaseAt: Date) {
  const slots = await ctx.db.select().from(examSlots).where(eq(examSlots.examId, examId))
  const last = lastSlotEnd(slots)
  if (!last) throw new AppError('VALIDATION_FAILED', 'Add at least one slot before scheduling the release')
  if (releaseAt <= last)
    throw new AppError('VALIDATION_FAILED', `Release time must be after the last slot ends (${last.toISOString()})`)
}

/**
 * The release transaction (§11.7 step 2–3): flip every result to `released`, set the exam status, record the
 * release, audit, then queue one email per candidate. Idempotent — a released exam is a no-op.
 */
export async function executeRelease(ctx: Ctx, examId: string, actorId: string | null = null) {
  const [exam] = await ctx.db.select().from(exams).where(eq(exams.id, examId))
  if (!exam) throw new AppError('NOT_FOUND', 'Exam not found')
  if (exam.status === 'results_released' || exam.releasedAt) return { released: 0, already: true }
  if (!exam.releaseAt) throw new AppError('CONFLICT', 'No release time set')
  if (exam.releaseAt.getTime() > Date.now() + 1000) throw new AppError('CONFLICT', 'Release time has not arrived')

  const done = await ctx.db.transaction(async (tx) => {
    // Serialise per exam: a concurrent caller (double click, retry, the overdue sweep) blocks here until the first
    // commits, then sees it released and writes nothing.
    const [locked] = await tx.select().from(exams).where(eq(exams.id, examId)).for('no key update')
    if (!locked) throw new AppError('NOT_FOUND', 'Exam not found')
    // Wait out an in-flight recompute (blocking, same key as the recompute's try-lock) so the release publishes the
    // recomputed scores. Lock order is exam row -> 7461003 -> results rows -> 7461001 for both, so no deadlock cycle.
    await tx.execute(sql`select pg_advisory_xact_lock(7461003, hashtext(${examId}))`)
    if (locked.status === 'results_released' || locked.releasedAt) return null
    // The release time may have been changed between the pre-check and the lock; trust the locked row.
    if (!locked.releaseAt) throw new AppError('CONFLICT', 'No release time set')
    if (locked.releaseAt.getTime() > Date.now() + 1000) throw new AppError('CONFLICT', 'Release time has not arrived')
    // Still-active sessions can't exist after the last slot, but finalize defensively by refusing to release.
    const [{ active } = { active: 0 }] = await tx.execute<{ active: number }>(
      sql`select count(*)::int as active from app.sessions where exam_id = ${examId} and status = 'active'`,
    )
    if (active > 0) throw new AppError('CONFLICT', `${active} sessions are still active`)
    const flipped = await tx
      .update(results)
      .set({ status: 'released' })
      .where(and(eq(results.examId, examId), eq(results.status, 'withheld')))
      .returning({ candidateId: results.candidateId, disqualified: results.disqualified })
    const now = new Date()
    await tx.update(exams).set({ status: 'results_released', releasedAt: now }).where(eq(exams.id, examId))
    const counts = { released: flipped.length, disqualified: flipped.filter((f) => f.disqualified).length }
    const [rel] = await tx
      .select()
      .from(resultReleases)
      .where(and(eq(resultReleases.examId, examId), isNull(resultReleases.executedAt)))
    if (rel)
      await tx
        .update(resultReleases)
        .set({ executedAt: now, executedBy: actorId, counts, status: 'executed' })
        .where(eq(resultReleases.id, rel.id))
    else
      await tx.insert(resultReleases).values({
        examId,
        scheduledAt: locked.releaseAt,
        executedAt: now,
        executedBy: actorId,
        counts,
        status: 'executed',
      })
    await writeAudit(tx, { actorId, action: 'release.execute', entity: 'exam', entityId: examId, diff: counts })
    const ids = flipped.map((f) => f.candidateId)
    const recipients = ids.length
      ? await tx
          .select({ id: users.id, email: users.email, name: users.name })
          .from(users)
          .where(inArray(users.id, ids))
      : []
    const dq = new Set(flipped.filter((f) => f.disqualified).map((f) => f.candidateId))
    return { released: flipped.length, recipients: recipients.map((r) => ({ ...r, disqualified: dq.has(r.id) })) }
  })
  if (!done) return { released: 0, already: true }
  const { released, recipients } = done

  // Fan-out: one notification row + one job per candidate; the worker's limiter enforces EMAIL_RATE_PER_MIN.
  for (let i = 0; i < recipients.length; i += 500) {
    const chunk = recipients.slice(i, i + 500)
    const rows = await ctx.db
      .insert(notifications)
      .values(
        chunk.map((r) => ({
          userId: r.id,
          toEmail: r.email,
          examId,
          template: r.disqualified ? 'disqualified' : 'result_available',
        })),
      )
      .returning({
        id: notifications.id,
        userId: notifications.userId,
        toEmail: notifications.toEmail,
        template: notifications.template,
      })
    const byId = new Map(chunk.map((r) => [r.id, r]))
    await ctx.queues.email.addBulk(
      rows.map((n) => ({
        name: n.template,
        data: {
          notificationId: n.id,
          to: n.toEmail,
          template: n.template as EmailJob['template'],
          data: {
            name: byId.get(n.userId!)?.name ?? '',
            examTitle: exam.title,
            portalUrl: `${ctx.config.APP_ORIGIN_CANDIDATE}/result`,
          },
        } satisfies EmailJob,
        opts: {
          attempts: 5,
          backoff: { type: 'exponential', delay: 5_000 },
          removeOnComplete: 1000,
          removeOnFail: 5000,
        },
      })),
    )
  }
  ctx.log.info({ examId, released }, 'results released')
  // §8.5: views are refreshed at release too, so the post-release dashboards are exact. Never blocks the release.
  await refreshAnalytics(ctx).catch((err: Error) =>
    ctx.log.warn({ err: err.message }, 'analytics refresh after release failed'),
  )
  return { released, already: false }
}

/** Safety sweep (every minute): release overdue exams even if the delayed job was lost. */
export async function releaseOverdue(ctx: Ctx) {
  const due = await ctx.db
    .select({ id: exams.id })
    .from(exams)
    .where(
      and(
        lte(exams.releaseAt, new Date()),
        isNull(exams.releasedAt),
        inArray(exams.status, ['scheduled', 'live', 'closed']),
      ),
    )
  let n = 0
  for (const e of due) {
    try {
      await executeRelease(ctx, e.id)
      n++
    } catch (err) {
      ctx.log.warn({ err, examId: e.id }, 'overdue release skipped')
    }
  }
  return n
}

export async function releaseReport(ctx: Ctx, examId: string) {
  const rows = await ctx.db
    .select({ status: notifications.status, template: notifications.template, n: sql<number>`count(*)::int` })
    .from(notifications)
    .where(and(eq(notifications.examId, examId), inArray(notifications.template, ['result_available', 'disqualified'])))
    .groupBy(notifications.status, notifications.template)
  const failed = await ctx.db
    .select({ email: notifications.toEmail, error: notifications.lastError, attempts: notifications.attempts })
    .from(notifications)
    .where(and(eq(notifications.examId, examId), eq(notifications.status, 'failed')))
    .limit(500)
  const sum = (s: string) => rows.filter((r) => r.status === s).reduce((a, r) => a + r.n, 0)
  return {
    sent: sum('sent'),
    failed: sum('failed'),
    pending: sum('queued'),
    bounced: sum('bounced'),
    byTemplate: rows,
    failures: failed,
  }
}

/** Time-driven exam status (scheduled → live → closed). */
export async function advanceExamStatuses(ctx: Ctx) {
  await ctx.db.execute(sql`
    update app.exams e set status = 'live', updated_at = now()
    where e.status = 'scheduled' and exists (select 1 from app.exam_slots s where s.exam_id = e.id and s.start_at <= now())`)
  await ctx.db.execute(sql`
    update app.exams e set status = 'closed', updated_at = now()
    where e.status = 'live'
      and not exists (select 1 from app.exam_slots s where s.exam_id = e.id and s.end_at + interval '2 minutes' > now())
      and not exists (select 1 from app.sessions x where x.exam_id = e.id and x.status = 'active')`)
}

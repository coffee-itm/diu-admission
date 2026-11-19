import { randomBytes } from 'node:crypto'
import {
  and,
  candidateProfiles,
  disconnects,
  eq,
  exams,
  inArray,
  isNull,
  lt,
  programs,
  results,
  sessionAnswers,
  sessions,
  sql,
  type DbOrTx,
} from '@diu/db'
import {
  calculateScore,
  DEADLINE_GRACE_MS,
  fastAnswers,
  resolvePolicy,
  resolveThresholds,
  type Thresholds,
  type ViolationPolicy,
} from '@diu/domain'
import { AppError } from '../lib/errors'
import type { Ctx } from './context'
import { K } from './keys'
import { releaseLock, withSessionLock } from './sessionLock'
import {
  answerKey,
  appendEvent,
  ensureHot,
  getAnswers,
  getCounts,
  getPendingFinal,
  publishToConsole,
  publishToSession,
  recordPendingFinal,
  riskOf,
  type HotAnswer,
  type PaperEntry,
} from './sessions'

export { getPendingFinal, recordPendingFinal }

/** Writes the hot answers + counters of one session to Postgres (one multi-row upsert). */
export async function flushSession(ctx: Ctx, sessionId: string, db: DbOrTx = ctx.db) {
  const [answers, counts, metaRaw] = await Promise.all([
    getAnswers(ctx, sessionId),
    getCounts(ctx, sessionId),
    ctx.redis.hgetall(K.meta(sessionId)),
  ])
  if (!metaRaw.examId) return 0
  const rows = Object.entries(answers).map(([qid, a]: [string, HotAnswer]) => ({
    sessionId,
    questionId: qid,
    optionId: a.o,
    flagged: a.f,
    visited: a.v,
    timeMs: a.t,
    seq: a.s,
    updatedAt: new Date(),
  }))
  if (rows.length)
    await db
      .insert(sessionAnswers)
      .values(rows)
      .onConflictDoUpdate({
        target: [sessionAnswers.sessionId, sessionAnswers.questionId],
        set: {
          optionId: sql`excluded.option_id`,
          flagged: sql`excluded.flagged`,
          visited: sql`excluded.visited`,
          timeMs: sql`excluded.time_ms`,
          seq: sql`excluded.seq`,
          updatedAt: sql`excluded.updated_at`,
        },
        setWhere: sql`${sessionAnswers.seq} <= excluded.seq`,
      })
  const policy = JSON.parse(metaRaw.policy ?? '{}') as ViolationPolicy
  const risk = riskOf(counts, resolvePolicy(policy))
  await db
    .update(sessions)
    .set({
      lastSeq: Number(metaRaw.lastSeq ?? 0),
      violationCounts: counts,
      riskScore: risk.score,
      riskLevel: risk.level,
    })
    .where(eq(sessions.id, sessionId))
  return rows.length
}

/** Flushes every dirty session (worker job `flushSessions`, every FLUSH_INTERVAL_MS). */
export async function flushDirty(ctx: Ctx, batch = 500) {
  let total = 0
  for (;;) {
    const ids = await ctx.redis.spop(K.dirty, batch)
    if (!ids || ids.length === 0) break
    for (const id of ids) {
      try {
        total += await flushSession(ctx, id)
      } catch (err) {
        await ctx.redis.sadd(K.dirty, id)
        ctx.log.error({ err, sessionId: id }, 'flush failed')
      }
    }
    if (ids.length < batch) break
  }
  return total
}

/** Hot state of a terminal session: final status, out of the active/dirty sets, short TTLs. */
async function closeHot(ctx: Ctx, sessionId: string, status: string) {
  await ctx.redis
    .multi()
    .hset(K.meta(sessionId), 'status', status)
    .zrem(K.active, sessionId)
    .srem(K.dirty, sessionId)
    .expire(K.meta(sessionId), 3600)
    .expire(K.answers(sessionId), 3600)
    .expire(K.counts(sessionId), 3600)
    .expire(K.paper(sessionId), 3600)
    .del(K.pendingFinal(sessionId))
    .exec()
}

export type FinalReason = 'submitted' | 'expired' | 'terminated' | 'disqualified'

/** D-19 strength order: a stronger decision is never replaced by a weaker one. */
const STRENGTH: Record<FinalReason, number> = { disqualified: 3, terminated: 2, submitted: 1, expired: 1 }

/**
 * Submit / expire / terminate (§11.5): flush → score → result (withheld) → session terminal → notify.
 * Idempotent: a second call returns the existing outcome.
 *
 * D-05: before scoring, Valkey `status` is flipped to `finalizing` under the session lock. That waits for any in-flight
 * `processMessages`, and every later locked writer sees `status !== 'active'` and throws (CONFLICT while finalizing, no ack),
 * so an acked answer is always part of the score. Must NOT be called while holding the session lock (not re-entrant).
 */
export async function finalizeSession(ctx: Ctx, sessionId: string, reason: FinalReason, detail?: string) {
  // finLock is owned (random token, compare-and-delete): only the owner flips/restores the hot status (D-05).
  const finToken = randomBytes(12).toString('base64url')
  const acquire = async () => (await ctx.redis.set(K.finLock(sessionId), finToken, 'EX', 30, 'NX')) === 'OK'
  if (!(await acquire())) {
    // Another replica is finalizing: wait for it to finish (terminal -> `already`) or give up (lock freed -> take over).
    let got = false
    for (let i = 0; i < 50 && !got; i++) {
      await new Promise((r) => setTimeout(r, 100))
      const [s] = await ctx.db.select({ status: sessions.status }).from(sessions).where(eq(sessions.id, sessionId))
      if (s && s.status !== 'active') return { status: s.status, already: true }
      got = await acquire()
    }
    if (!got) throw new AppError('CONFLICT', 'Session is being finalized, retry')
  }
  try {
    const [row] = await ctx.db
      .select({ s: sessions, exam: exams, programId: candidateProfiles.programId, programCode: programs.code })
      .from(sessions)
      .innerJoin(exams, eq(exams.id, sessions.examId))
      .innerJoin(candidateProfiles, eq(candidateProfiles.userId, sessions.candidateId))
      .innerJoin(programs, eq(programs.id, candidateProfiles.programId))
      .where(eq(sessions.id, sessionId))
    if (!row) throw new Error(`session ${sessionId} not found`)
    if (row.s.status !== 'active') return { status: row.s.status, already: true }

    await ensureHot(ctx, sessionId)
    // D-19: a pending policy decision stronger than what the caller asks for wins (submit/expiry can't override it).
    // Read it under the same session lock that flips `finalizing`: a writer that records one while holding the lock
    // is then always seen, and no writer can record one after the flip (they all see `finalizing`).
    // Read before the flip: if the read throws, the status is still `active` (the restore below isn't armed yet).
    const pending = await withSessionLock(ctx, sessionId, async () => {
      const p = await getPendingFinal(ctx, sessionId)
      await ctx.redis.hset(K.meta(sessionId), 'status', 'finalizing')
      return p
    })
    if (pending && STRENGTH[pending.status] > STRENGTH[reason]) {
      ctx.log.info({ sessionId, requested: reason, applied: pending.status }, 'pending decision applied')
      reason = pending.status
      detail = pending.reason
    }
    try {
      const meta = await ensureHot(ctx, sessionId)
      const now = new Date()
      const paper = row.s.paper as PaperEntry[]
      const answers = await getAnswers(ctx, sessionId)
      const counts = await getCounts(ctx, sessionId)
      const policy = resolvePolicy(row.exam.violationPolicy as Partial<ViolationPolicy>)

      // Detector #16 (server side): too-fast answering.
      const times = Object.values(answers)
        .filter((a) => a.o)
        .map((a) => a.t)
      const isFast = fastAnswers(times)
      if (isFast) {
        counts.fast_answers = (counts.fast_answers ?? 0) + 1
        await appendEvent(ctx, sessionId, meta, {
          type: 'fast_answers',
          payload: { source: 'server', answered: times.length },
        })
        await ctx.redis.hset(K.counts(sessionId), 'fast_answers', String(counts.fast_answers))
      }

      const key = await answerKey(
        ctx,
        paper.map((p) => p.qid),
      )
      const thresholds = resolveThresholds(
        row.exam.thresholds as Partial<Thresholds>,
        (row.exam.programOverrides as Record<string, Partial<Thresholds>>)[row.programCode],
        (row.exam.programOverrides as Record<string, Partial<Thresholds>>)[row.programId],
      )
      const score = calculateScore({
        answers: Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, v.o])),
        questions: paper.map((p) => ({
          id: p.qid,
          section: p.section,
          correctOptionId: key.get(p.qid) ?? '',
          optionIds: p.optionOrder,
        })),
        thresholds,
        timeTakenSec: Math.max(
          0,
          Math.round((Math.min(now.getTime(), row.s.deadlineAt.getTime()) - row.s.startedAt.getTime()) / 1000),
        ),
      })
      const risk = riskOf(counts, policy)
      const status: FinalReason = reason
      const disqualified = status === 'disqualified'
      const integrityStatus = disqualified
        ? 'disqualified'
        : status === 'terminated' && policy.afterTerminate === 'disqualify_pending_review'
          ? 'pending_review'
          : risk.level === 'high' || isFast
            ? 'flagged'
            : 'clear'

      await ctx.db.transaction(async (tx) => {
        await flushSession(ctx, sessionId, tx)
        await tx
          .update(sessions)
          .set({
            status,
            submittedAt: now,
            terminatedReason: detail ?? null,
            violationCounts: counts,
            riskScore: risk.score,
            riskLevel: risk.level,
          })
          .where(and(eq(sessions.id, sessionId), eq(sessions.status, 'active')))
        await tx
          .insert(results)
          .values({
            sessionId,
            examId: row.s.examId,
            candidateId: row.s.candidateId,
            programId: row.programId,
            sectionScores: score.sectionScores,
            totalScore: score.totalScore,
            totalQuestions: score.totalQuestions,
            percentage: score.percentage,
            eligibility: score.eligibility,
            failedSections: score.failedSections,
            timeTakenSec: score.timeTakenSec,
            submittedAt: now,
            thresholdsUsed: thresholds as unknown as Record<string, number>,
            status: 'withheld',
            disqualified,
            integrityStatus,
          })
          .onConflictDoNothing({ target: results.sessionId })
        if (meta.disconnectId)
          await tx
            .update(disconnects)
            .set({ decision: status === 'disqualified' ? 'disqualified' : 'expired' })
            .where(and(eq(disconnects.id, meta.disconnectId), isNull(disconnects.decision)))
      })

      await appendEvent(ctx, sessionId, meta, { type: `session_${status}`, payload: { reason: detail ?? status } })
      await closeHot(ctx, sessionId, status)

      const msg =
        status === 'submitted' || status === 'expired'
          ? ({ t: 'submitted', reason: status } as const)
          : ({ t: 'terminated', reason: detail ?? status } as const)
      await publishToSession(ctx, sessionId, msg)
      await publishToConsole(ctx, row.s.examId, { t: 'alert', kind: status, sessionId, detail: detail ?? null })
      return { status, already: false }
    } catch (err) {
      // A failed finalize must never leave the hot status at `finalizing`. DB row terminal (failed after commit): mirror it
      // and clean up. Still active (or unreadable): restore `active`; the expiry sweep re-finalizes later.
      const cur = await ctx.db
        .select({ status: sessions.status })
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .then(
          (r) => r[0]?.status,
          () => undefined,
        )
      if (cur && cur !== 'active') await closeHot(ctx, sessionId, cur).catch(() => undefined)
      else await ctx.redis.hset(K.meta(sessionId), 'status', 'active').catch(() => undefined)
      throw err
    }
  } finally {
    await releaseLock(ctx, K.finLock(sessionId), finToken)
  }
}

/**
 * D-14: a policy decision (terminate/disqualify) must survive a retryable CONFLICT (session lock or finLock busy): queue a
 * worker job (`fin-<id>` dedupes; BullMQ forbids ':' in custom ids) that retries finalize with backoff.
 */
export async function finalizeOrQueue(
  ctx: Ctx,
  sessionId: string,
  status: 'terminated' | 'disqualified',
  reason: string,
) {
  // Record BEFORE the attempt: a submit/sweep grabbing finLock in between then still applies this decision (closeHot clears the key).
  await recordPendingFinal(ctx, sessionId, status, reason)
  try {
    return await finalizeSession(ctx, sessionId, status, reason)
  } catch (err) {
    if (!(err instanceof AppError) || err.code !== 'CONFLICT') throw err
    ctx.log.warn({ sessionId, status }, 'finalize busy, queued for the worker')
    await ctx.queues.maintenance.add(
      'finalizeSession',
      { sessionId, status, reason },
      {
        jobId: `fin-${sessionId}`,
        attempts: 5,
        backoff: { type: 'exponential', delay: 1000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    )
    return undefined
  }
}

/** Worker handler of the `finalizeSession` maintenance job (D-14); a throw makes BullMQ retry with backoff. */
export const runFinalizeJob = (
  ctx: Ctx,
  d: { sessionId: string; status: 'terminated' | 'disqualified'; reason: string },
) => finalizeSession(ctx, d.sessionId, d.status, d.reason)

/** Folds Valkey exposure counters into questions.served_count (worker, every 30 s). */
export async function flushServed(ctx: Ctx) {
  const tmp = `${K.served}:flush:${Date.now()}`
  try {
    await ctx.redis.rename(K.served, tmp)
  } catch {
    return 0 // nothing to flush
  }
  const counts = await ctx.redis.hgetall(tmp)
  const rows = Object.entries(counts)
  if (rows.length) {
    const ids = rows.map(([id]) => id)
    const ns = rows.map(([, n]) => Number(n))
    await ctx.db.execute(
      sql`update app.questions q set served_count = q.served_count + v.n from unnest(${ids}::uuid[], ${ns}::int[]) as v(id, n) where q.id = v.id`,
    )
  }
  await ctx.redis.del(tmp)
  return rows.length
}

/** Expiry sweep (worker every 15 s): finalize sessions past deadline + grace (§11.3). */
export async function expireOverdue(ctx: Ctx) {
  const cutoff = new Date(Date.now() - DEADLINE_GRACE_MS)
  const rows = await ctx.db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.status, 'active'), lt(sessions.deadlineAt, cutoff)))
    .limit(500)
  for (const r of rows) {
    try {
      await finalizeSession(ctx, r.id, 'expired', 'deadline')
    } catch (err) {
      ctx.log.error({ err, sessionId: r.id }, 'expire failed')
    }
  }
  return rows.length
}

/** Offline detection (§12.5): no heartbeat for 15 s → record a disconnect. */
export async function markOffline(ctx: Ctx, offlineAfterMs = 15_000) {
  const cutoff = Date.now() - offlineAfterMs
  const ids = await ctx.redis.zrangebyscore(K.active, '-inf', cutoff, 'LIMIT', 0, 1000)
  for (const id of ids) {
    const h = await ctx.redis.hgetall(K.meta(id))
    // D-17: a `finalizing` session stays in K.active (finalize may fail and restore `active`); only claim active ones.
    if (h.status === 'finalizing') continue
    const score = await ctx.redis.zscore(K.active, id)
    const removed = await ctx.redis.zrem(K.active, id)
    if (!removed) continue
    if (!h.examId || h.status !== 'active' || h.offline === '1') continue
    // Re-check after the claim: finalize may have flipped the status in between. Terminal -> stay out; finalizing -> put it back.
    const [st, off] = await ctx.redis.hmget(K.meta(id), 'status', 'offline')
    if (st !== 'active' || off === '1') {
      if (st === 'finalizing' && score) await ctx.redis.zadd(K.active, score, id)
      continue
    }
    const lastHb = Number(h.lastHb ?? cutoff)
    const [d] = await ctx.db
      .insert(disconnects)
      .values({ sessionId: id, offlineAt: new Date(lastHb) })
      .returning({ id: disconnects.id })
    await ctx.redis.hset(K.meta(id), { offline: '1', offlineAt: String(lastHb), disconnectId: d!.id })
    await publishToConsole(ctx, h.examId, { t: 'alert', kind: 'offline', sessionId: id })
  }
  return ids.length
}

/** Bulk helper for the live console (ISP outage runbook): allow every currently offline session to reconnect. */
export async function allowReconnectAll(ctx: Ctx, examId: string) {
  const rows = await ctx.db
    .select({ id: sessions.id, deadlineAt: sessions.deadlineAt })
    .from(sessions)
    .where(and(eq(sessions.examId, examId), eq(sessions.status, 'active')))
  let n = 0
  for (const r of rows) {
    const off = await ctx.redis.hget(K.meta(r.id), 'offline')
    if (off === '1') {
      await ctx.redis.set(K.allow(r.id), '1', 'PXAT', r.deadlineAt.getTime() + DEADLINE_GRACE_MS)
      n++
    }
  }
  return n
}

export async function sessionIdsFor(db: DbOrTx, examId: string) {
  return db
    .select({ id: sessions.id })
    .from(sessions)
    .where(and(eq(sessions.examId, examId), inArray(sessions.status, ['active'])))
}

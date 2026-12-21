import { randomBytes, randomInt } from 'node:crypto'
import type { FastifyRequest } from 'fastify'
import { and, eq, examSlots, exams, registrations, sessions, sql, users } from '@diu/db'
import {
  buildPaper,
  computeDeadline,
  DEADLINE_GRACE_MS,
  effectiveExamStatus,
  isSlotOpen,
  PaperBuildError,
  SECTION_NAMES,
  type BankQuestion,
  type SectionCode,
} from '@diu/domain'
import type { SessionState, StartSessionResponse } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import { finalizeOrQueue, finalizeSession, getPendingFinal } from '../../core/finalize'
import { K } from '../../core/keys'
import { withSessionLock } from '../../core/sessionLock'
import {
  appendEvent,
  assertWritable,
  checkReconnect,
  ensureHot,
  getAnswers,
  getPaper,
  isPastGrace,
  publishToConsole,
  recordClientEvent,
  remainingFor,
  type HotMeta,
} from '../../core/sessions'
import { decrypt, encrypt, sha256, safeEqual } from '../../lib/crypto'
import { ipAllowed } from '../../lib/ipallow'
import { singleFlight } from '../../lib/singleFlight'
import { AppError } from '../../lib/errors'

export async function loadOwnedSession(ctx: Ctx, sessionId: string, candidateId: string) {
  const meta = await ensureHot(ctx, sessionId)
  if (meta.candidateId !== candidateId) throw new AppError('NOT_FOUND', 'Session not found')
  return meta
}

/** SEB Config Key check (§12.3): header = SHA256(absoluteURL + ConfigKey). */
export function verifySeb(ctx: Ctx, req: FastifyRequest, configKeyEnc: string | null): boolean {
  if (!configKeyEnc) return false
  const header = req.headers['x-safeexambrowser-configkeyhash']
  if (typeof header !== 'string') return false
  const key = decrypt(ctx.config.encryptionKey, configKeyEnc).toString()
  const url = `${ctx.config.API_ORIGIN}${req.url}`
  return safeEqual(sha256(url + key), header.toLowerCase())
}

async function examBank(ctx: Ctx, examId: string, codes: string[]): Promise<BankQuestion[]> {
  const cacheKey = `diu:bank:${examId}`
  const cached = await ctx.redis.get(cacheKey)
  if (cached) return JSON.parse(cached) as BankQuestion[]
  return singleFlight(cacheKey, () => loadBank(ctx, cacheKey, codes))
}

async function loadBank(ctx: Ctx, cacheKey: string, codes: string[]): Promise<BankQuestion[]> {
  const rows = await ctx.db.execute<{
    id: string
    version: number
    code: string
    difficulty: 'easy' | 'medium' | 'hard'
    served_count: number
    option_ids: string[]
  }>(sql`
    select q.id, q.version, s.code, q.difficulty, q.served_count, array_agg(o.id order by o.label) as option_ids
    from app.questions q
    join app.sections s on s.id = q.section_id
    join app.question_options o on o.question_id = q.id
    where q.status = 'approved' and s.code in ${
      codes.length
        ? sql`(${sql.join(
            codes.map((c) => sql`${c}`),
            sql`, `,
          )})`
        : sql`('')`
    }
    group by q.id, s.code`)
  const bank = rows.map((r) => ({
    id: r.id,
    version: r.version,
    sectionCode: r.code,
    difficulty: r.difficulty,
    servedCount: r.served_count,
    optionIds: r.option_ids,
  }))
  await ctx.redis.set(cacheKey, JSON.stringify(bank), 'EX', 60)
  return bank
}

export async function buildState(ctx: Ctx, sessionId: string, meta: HotMeta): Promise<SessionState> {
  const [exam] = await ctx.db
    .select({
      title: exams.title,
      securityProfile: exams.securityProfile,
      releaseAt: exams.releaseAt,
      sections: exams.sections,
      webcamRequired: exams.webcamRequired,
      renderMode: exams.renderMode,
    })
    .from(exams)
    .where(eq(exams.id, meta.examId))
  const [paper, answers] = await Promise.all([getPaper(ctx, sessionId), getAnswers(ctx, sessionId)])
  const sectionsOut: SessionState['sections'] = []
  paper.forEach((p, i) => {
    const last = sectionsOut.at(-1)
    if (last && last.code === p.section) last.count++
    else
      sectionsOut.push({
        code: p.section,
        name: SECTION_NAMES[p.section as SectionCode] ?? p.section,
        count: 1,
        start: i,
      })
  })
  return {
    sessionId,
    examId: meta.examId,
    examTitle: exam?.title ?? '',
    // `finalizing` is a Valkey-only transient state; to the client the session is still active.
    status: (meta.status === 'finalizing' ? 'active' : meta.status) as SessionState['status'],
    startedAt: new Date(meta.startedAt).toISOString(),
    deadlineAt: new Date(meta.deadline).toISOString(),
    lastSeq: meta.lastSeq,
    sections: sectionsOut,
    items: paper.map((p, index) => {
      const a = answers[p.qid]
      return {
        index,
        qid: p.qid,
        section: p.section,
        answered: !!a?.o,
        flagged: !!a?.f,
        visited: !!a?.v,
        optionId: a?.o ?? null,
      }
    }),
    remaining: await remainingFor(ctx, sessionId, meta),
    watermark: `C-${meta.candidateId.slice(-6).toUpperCase()} · S-${sessionId.slice(-6).toUpperCase()}`,
    securityProfile: exam?.securityProfile ?? 'REMOTE',
    releaseAt: exam?.releaseAt?.toISOString() ?? null,
    focusLostGraceMs: meta.policy.focusLostGraceMs,
    webcamRequired: exam?.webcamRequired ?? false,
    renderMode: (exam?.renderMode as 'text' | 'image' | undefined) ?? 'text',
  }
}

/**
 * Start or resume (§11.1). Checks in order, each with its own error code; the paper + session are created in
 * one transaction; resume applies the reconnect rule (§12.5).
 */
export async function startOrResume(
  ctx: Ctx,
  req: FastifyRequest,
  input: { examId: string; deviceId: string; webcamGranted: boolean },
): Promise<StartSessionResponse> {
  const candidateId = req.actor!.id
  // One snapshot for eligibility and resume. Left joins preserve the ordered errors below.
  const [entry] = await ctx.db
    .select({
      verified: users.emailVerifiedAt,
      exam: exams,
      registrationId: registrations.id,
      slot: examSlots,
      existing: { id: sessions.id, status: sessions.status },
    })
    .from(users)
    .leftJoin(exams, eq(exams.id, input.examId))
    .leftJoin(registrations, and(eq(registrations.examId, exams.id), eq(registrations.candidateId, users.id)))
    .leftJoin(examSlots, eq(examSlots.id, registrations.slotId))
    .leftJoin(sessions, eq(sessions.registrationId, registrations.id))
    .where(eq(users.id, candidateId))
  if (!entry?.verified) throw new AppError('EMAIL_NOT_VERIFIED', 'Verify your email first')
  const { exam, registrationId, slot, existing } = entry
  if (!exam) throw new AppError('NOT_FOUND', 'Exam not found')
  if (!registrationId) throw new AppError('FORBIDDEN', 'You are not registered for this exam')
  const now = new Date()

  if (existing) {
    if (existing.status !== 'active')
      throw new AppError('ALREADY_ATTEMPTED', 'You have already taken this exam', { status: existing.status })
    const meta = await ensureHot(ctx, existing.id)
    if (isPastGrace(meta)) {
      // A stronger pending decision may win over `expired`: report the real outcome.
      const r = await finalizeSession(ctx, existing.id, 'expired', 'deadline')
      if (r.status === 'terminated' || r.status === 'disqualified')
        throw new AppError('SESSION_TERMINATED', 'This exam session has ended', { status: r.status })
      throw new AppError('SESSION_EXPIRED', 'Time is up — your answers were submitted')
    }
    // D-19: a policy decision is waiting to be applied (its job may be lost): apply it BEFORE the reconnect check, which
    // would otherwise disqualify with a misleading "Offline" reason.
    const pend = await getPendingFinal(ctx, existing.id)
    if (pend) {
      await finalizeOrQueue(ctx, existing.id, pend.status, pend.reason)
      throw new AppError('SESSION_TERMINATED', 'This exam session has ended', { status: pend.status })
    }
    if (exam.securityProfile === 'LAB' && !verifySeb(ctx, req, exam.sebConfigKeyEnc))
      throw new AppError('SEB_REQUIRED', 'Open this exam in Safe Exam Browser')
    if (exam.securityProfile === 'LAB' && !ipAllowed(req.ip, exam.ipAllowlist))
      throw new AppError('SEB_REQUIRED', 'This exam can only be taken from a campus lab network', {
        reason: 'IP_NOT_ALLOWED',
      })
    const rc = await withSessionLock(ctx, existing.id, async () => {
      const lm = await ensureHot(ctx, existing.id)
      assertWritable(lm)
      const r = await checkReconnect(ctx, existing.id, lm, null)
      if (r.decision === 'disqualified') return r
      if (lm.deviceId !== input.deviceId) {
        const live = await ctx.redis.exists(K.socket(existing.id))
        const d = live
          ? await recordClientEvent(ctx, existing.id, lm, {
              type: 'multi_device',
              data: { previous: lm.deviceId.slice(0, 8), next: input.deviceId.slice(0, 8) },
              source: 'server',
            })
          : undefined
        await ctx.redis.hset(K.meta(existing.id), 'deviceId', input.deviceId)
        await ctx.db.update(sessions).set({ deviceId: input.deviceId }).where(eq(sessions.id, existing.id))
        if (d?.terminate) return { ...r, terminate: d.terminate }
      }
      return r
    })
    // D-20: the policy engine decided to end the session on this resume: apply it (finalize must run outside the lock).
    if ('terminate' in rc && rc.terminate) {
      await finalizeOrQueue(ctx, existing.id, rc.terminate.status, rc.terminate.reason)
      throw new AppError('SESSION_TERMINATED', 'This exam session has ended', { status: rc.terminate.status })
    }
    if (rc.decision === 'disqualified') {
      await finalizeOrQueue(
        ctx,
        existing.id,
        'disqualified',
        `Offline ${rc.gapSec}s > limit ${meta.reconnectLimitSec}s`,
      )
      throw new AppError('RECONNECT_WINDOW_EXCEEDED', 'You were offline longer than allowed', {
        gapSec: rc.gapSec,
        limitSec: meta.reconnectLimitSec,
      })
    }
    const fresh = await ensureHot(ctx, existing.id)
    assertWritable(fresh)
    return { ...(await buildState(ctx, existing.id, fresh)), sessionKey: fresh.key, resumed: true }
  }

  const status = effectiveExamStatus(exam.status, slot ? [slot] : [], now)
  if (!slot || !['scheduled', 'live'].includes(status) || !isSlotOpen(slot, now))
    throw new AppError('EXAM_NOT_OPEN', 'Your exam slot is not open', {
      startAt: slot?.startAt.toISOString(),
      endAt: slot?.endAt.toISOString(),
    })
  let sebVerified = false
  if (exam.securityProfile === 'LAB') {
    sebVerified = verifySeb(ctx, req, exam.sebConfigKeyEnc)
    if (!sebVerified) throw new AppError('SEB_REQUIRED', 'Open this exam in Safe Exam Browser')
    if (!ipAllowed(req.ip, exam.ipAllowlist))
      throw new AppError('SEB_REQUIRED', 'This exam can only be taken from a campus lab network', {
        reason: 'IP_NOT_ALLOWED',
      })
  }
  if (exam.webcamRequired && !input.webcamGranted)
    throw new AppError('FORBIDDEN', 'This exam requires camera access', { reason: 'WEBCAM_REQUIRED' })

  const cachedBank = await examBank(
    ctx,
    exam.id,
    exam.sections.map((s) => s.sectionCode),
  )
  const live = await ctx.redis.hgetall(K.served)
  const bank = cachedBank.map((q) => ({ ...q, servedCount: q.servedCount + Number(live[q.id] ?? 0) }))
  let paper
  try {
    paper = buildPaper(exam.sections, bank, (max) => randomInt(max))
  } catch (e) {
    if (e instanceof PaperBuildError) {
      ctx.log.error({ examId: exam.id, err: e.message }, 'paper build failed')
      throw new AppError('CONFLICT', 'The exam could not be prepared. Please tell an invigilator.')
    }
    throw e
  }
  const key = randomBytes(32)
  const deadlineAt = computeDeadline(now, exam.durationMin, slot.endAt)
  if (deadlineAt.getTime() - now.getTime() < 60_000)
    throw new AppError('EXAM_NOT_OPEN', 'Less than a minute is left in your slot')

  const created = await ctx.db.transaction(async (tx) => {
    const [s] = await tx
      .insert(sessions)
      .values({
        registrationId,
        examId: exam.id,
        candidateId,
        startedAt: now,
        deadlineAt,
        paper,
        sessionKeyEnc: encrypt(ctx.config.encryptionKey, key),
        deviceId: input.deviceId,
        ip: req.ip,
        userAgent: String(req.headers['user-agent'] ?? '').slice(0, 300),
        sebVerified,
        declarationAt: now,
      })
      .onConflictDoNothing({ target: sessions.registrationId })
      .returning()
    if (!s) return null
    await tx.update(registrations).set({ status: 'started' }).where(eq(registrations.id, registrationId))
    return s
  })
  if (!created) return startOrResume(ctx, req, input) // lost a race with another tab: resume instead
  // Exposure counts: Valkey increments (no row locks under a start storm); the worker folds them into Postgres.
  const pipe = ctx.redis.pipeline()
  for (const p of paper) pipe.hincrby(K.served, p.qid, 1)
  await pipe.exec()

  const meta = await ensureHot(ctx, created.id)
  await ctx.redis
    .multi()
    .hset(K.meta(created.id), { lastHb: String(Date.now()) })
    .zadd(K.active, Date.now(), created.id)
    .exec()
  await appendEvent(ctx, created.id, meta, { type: 'integrity_agreed', payload: { at: now.toISOString() } })
  await appendEvent(ctx, created.id, meta, {
    type: 'session_started',
    payload: { deadlineAt: deadlineAt.toISOString(), questions: paper.length, sebVerified },
  })
  await publishToConsole(ctx, exam.id, { t: 'alert', kind: 'started', sessionId: created.id })
  return { ...(await buildState(ctx, created.id, meta)), sessionKey: meta.key, resumed: false }
}

export const GRACE_MS = DEADLINE_GRACE_MS

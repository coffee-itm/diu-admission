import { createHash } from 'node:crypto'
import {
  and,
  candidateProfiles,
  desc,
  disconnects,
  eq,
  exams,
  inArray,
  questionOptions,
  questions,
  sessionAnswers,
  sessionEditReceipts,
  sessionEvents,
  sessions,
  sql,
} from '@diu/db'
import {
  applyViolation,
  canonicalJson,
  DEADLINE_GRACE_MS,
  decideReconnect,
  isViolationType,
  remainingAllowance,
  resolvePolicy,
  riskLevel,
  riskScore,
  type ViolationPolicy,
} from '@diu/domain'
import { stateMessage, type ServerMessage, type StateMessage } from '@diu/schemas'
import type { Ctx } from './context'
import { K } from './keys'
import { decrypt, hmacB64url, safeEqual } from '../lib/crypto'
import { AppError } from '../lib/errors'
import { GENESIS_HASH } from './audit'
import { singleFlight } from '../lib/singleFlight'

export interface HotMeta {
  examId: string
  candidateId: string
  programId: string
  status: string
  startedAt: number
  deadline: number
  lastSeq: number
  lastHb: number
  deviceId: string
  ip: string
  offline: boolean
  offlineAt: number
  disconnectId: string
  key: string
  policy: ViolationPolicy
  reconnectLimitSec: number
  maxTotalOfflineSec: number | null
  offlineTotalSec: number
  lastHash: string
  index: number
}

export interface HotAnswer {
  o: string | null
  f: boolean
  v: boolean
  t: number
  s: number
}

export interface PaperEntry {
  qid: string
  version: number
  section: string
  optionOrder: string[]
}

const num = (v: string | undefined, d = 0) => (v === undefined || v === '' ? d : Number(v))

function parseMeta(h: Record<string, string>): HotMeta {
  return {
    examId: h.examId!,
    candidateId: h.candidateId!,
    programId: h.programId!,
    status: h.status!,
    startedAt: num(h.startedAt),
    deadline: num(h.deadline),
    lastSeq: num(h.lastSeq),
    lastHb: num(h.lastHb),
    deviceId: h.deviceId ?? '',
    ip: h.ip ?? '',
    offline: h.offline === '1',
    offlineAt: num(h.offlineAt),
    disconnectId: h.disconnectId ?? '',
    key: h.key!,
    policy: JSON.parse(h.policy ?? '{}') as ViolationPolicy,
    reconnectLimitSec: num(h.reconnectLimitSec, 120),
    maxTotalOfflineSec: h.maxTotalOfflineSec ? Number(h.maxTotalOfflineSec) : null,
    offlineTotalSec: num(h.offlineTotalSec),
    lastHash: h.lastHash || GENESIS_HASH,
    index: num(h.index),
  }
}

/** Loads the session's hot state into Valkey from Postgres if it isn't there (Valkey restart, other replica, …). */
export async function ensureHot(ctx: Ctx, sessionId: string): Promise<HotMeta> {
  const existing = await ctx.redis.hgetall(K.meta(sessionId))
  if (existing.examId) return parseMeta(existing)

  const [row] = await ctx.db
    .select({ s: sessions, exam: exams, programId: candidateProfiles.programId })
    .from(sessions)
    .innerJoin(exams, eq(exams.id, sessions.examId))
    .innerJoin(candidateProfiles, eq(candidateProfiles.userId, sessions.candidateId))
    .where(eq(sessions.id, sessionId))
  if (!row) throw new AppError('NOT_FOUND', 'Session not found')
  const s = row.s
  const [lastEvent] = await ctx.db
    .select({ hash: sessionEvents.hash })
    .from(sessionEvents)
    .where(eq(sessionEvents.sessionId, sessionId))
    .orderBy(desc(sessionEvents.id))
    .limit(1)
  const answers = await ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, sessionId))
  const policy = resolvePolicy(row.exam.violationPolicy as Partial<ViolationPolicy>)
  const now = Date.now()
  const meta: Record<string, string> = {
    examId: s.examId,
    candidateId: s.candidateId,
    programId: row.programId,
    status: s.status,
    startedAt: String(s.startedAt.getTime()),
    deadline: String(s.deadlineAt.getTime()),
    lastSeq: String(s.lastSeq),
    lastHb: String(now),
    deviceId: s.deviceId,
    ip: s.ip ?? '',
    offline: '0',
    key: decrypt(ctx.config.encryptionKey, s.sessionKeyEnc).toString('base64url'),
    policy: JSON.stringify(policy),
    reconnectLimitSec: String(row.exam.reconnectLimitSec),
    maxTotalOfflineSec: row.exam.maxTotalOfflineSec ? String(row.exam.maxTotalOfflineSec) : '',
    offlineTotalSec: String(s.offlineTotalSec),
    lastHash: lastEvent?.hash ?? GENESIS_HASH,
    index: '0',
  }
  const m = ctx.redis.multi()
  m.hset(K.meta(sessionId), meta)
  m.set(K.paper(sessionId), JSON.stringify(s.paper))
  if (answers.length)
    m.hset(
      K.answers(sessionId),
      Object.fromEntries(
        answers.map((a) => [
          a.questionId,
          JSON.stringify({ o: a.optionId, f: a.flagged, v: a.visited, t: a.timeMs, s: a.seq } satisfies HotAnswer),
        ]),
      ),
    )
  const counts = Object.entries(s.violationCounts ?? {}).filter(([, n]) => n > 0)
  if (counts.length) m.hset(K.counts(sessionId), Object.fromEntries(counts.map(([k, v]) => [k, String(v)])))
  // Terminal sessions rehydrated for reads must not linger in Valkey (same 1 h as finalize's closeHot).
  if (s.status !== 'active') for (const k of [K.meta, K.paper, K.answers, K.counts]) m.expire(k(sessionId), 3600)
  await m.exec()
  return parseMeta(meta)
}

export async function getPaper(ctx: Ctx, sessionId: string): Promise<PaperEntry[]> {
  const raw = await ctx.redis.get(K.paper(sessionId))
  if (raw) return JSON.parse(raw) as PaperEntry[]
  await ensureHot(ctx, sessionId)
  return JSON.parse((await ctx.redis.get(K.paper(sessionId))) ?? '[]') as PaperEntry[]
}

export async function getAnswers(ctx: Ctx, sessionId: string): Promise<Record<string, HotAnswer>> {
  const h = await ctx.redis.hgetall(K.answers(sessionId))
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, JSON.parse(v) as HotAnswer]))
}

export async function getCounts(ctx: Ctx, sessionId: string): Promise<Record<string, number>> {
  const h = await ctx.redis.hgetall(K.counts(sessionId))
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k, Number(v)]))
}

/** Verifies HMAC-SHA256(sessionKey, p) (§13.4) and parses the message. */
export function openEnvelope(meta: HotMeta, env: { p: string; mac: string }): StateMessage {
  const expected = hmacB64url(Buffer.from(meta.key, 'base64url'), env.p)
  if (!safeEqual(expected, env.mac)) throw new AppError('FORBIDDEN', 'Bad message signature')
  let parsed: unknown
  try {
    parsed = JSON.parse(env.p)
  } catch {
    throw new AppError('VALIDATION_FAILED', 'Malformed message')
  }
  const r = stateMessage.safeParse(parsed)
  if (!r.success) throw new AppError('VALIDATION_FAILED', 'Invalid message', r.error.issues)
  return r.data
}

/**
 * Appends to the session's hash-chained event log. The chain head is read from Postgres under a per-session
 * advisory lock (two-int form; the audit chain uses the single-key 7461001), so the chain stays linear no matter
 * which replica/path writes. `meta.lastHash` is only a cache.
 */
export async function appendEvent(
  ctx: Ctx,
  sessionId: string,
  meta: Pick<HotMeta, 'lastHash'>,
  e: { type: string; seq?: number | null; clientTs?: number | null; payload?: Record<string, unknown> },
) {
  const serverTs = new Date()
  const row = {
    sessionId,
    type: e.type,
    seq: e.seq ?? null,
    clientTs: e.clientTs ? new Date(e.clientTs) : null,
    serverTs,
    payload: e.payload ?? {},
  }
  const hash = await ctx.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7461002, hashtext(${sessionId}))`)
    const [last] = await tx
      .select({ hash: sessionEvents.hash })
      .from(sessionEvents)
      .where(eq(sessionEvents.sessionId, sessionId))
      .orderBy(desc(sessionEvents.id))
      .limit(1)
    const prevHash = last?.hash ?? GENESIS_HASH
    const h = createHash('sha256')
      .update(prevHash + canonicalJson(row))
      .digest('hex')
    await tx.insert(sessionEvents).values({ ...row, prevHash, hash: h })
    return h
  })
  meta.lastHash = hash
  await ctx.redis.hset(K.meta(sessionId), 'lastHash', hash)
  return hash
}

export function publishToSession(ctx: Ctx, sessionId: string, msg: ServerMessage & { except?: string }) {
  return ctx.pub.publish(K.sessChannel(sessionId), JSON.stringify(msg))
}

export function publishToConsole(ctx: Ctx, examId: string, msg: Record<string, unknown>) {
  return ctx.pub.publish(K.consoleChannel(examId), JSON.stringify({ ...msg, at: new Date().toISOString() }))
}

export function isPastGrace(meta: Pick<HotMeta, 'deadline'>, now = Date.now()) {
  return now > meta.deadline + DEADLINE_GRACE_MS
}

/** Hot status gate for writers (D-05): `finalizing` is transient → retryable CONFLICT; any other non-active status is final. */
export function assertWritable(meta: Pick<HotMeta, 'status'>) {
  if (meta.status === 'finalizing') throw new AppError('CONFLICT', 'Session is being finalized, retry')
  if (meta.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This exam session has ended')
}

export interface ProcessResult {
  acks: number[]
  out: ServerMessage[]
  terminate?: { reason: string; status: 'terminated' | 'disqualified' }
}

/** D-24: the 409 for "a policy decision is pending". Same code/status/body as any CONFLICT (nothing extra reaches the
 * candidate); the class lets the REST path recognise it and apply the decision. */
export class PendingDecisionError extends AppError {
  constructor() {
    super('CONFLICT', 'Session is being finalized, retry')
  }
}

type AnswerChange = { qid: string; seq: number; opt?: string | null; flagged?: boolean; elapsed?: number }
type Receipt = { seq: number; digest: string }

async function verifyReplay(ctx: Ctx, sessionId: string, receipts: Receipt[]) {
  if (!receipts.length) return
  const r = sessionEditReceipts
  const saved = await ctx.db
    .select({ seq: r.seq, digest: r.digest })
    .from(r)
    .where(
      and(
        eq(r.sessionId, sessionId),
        inArray(
          r.seq,
          receipts.map((item) => item.seq),
        ),
      ),
    )
  const bySeq = new Map(saved.map((item) => [item.seq, item.digest]))
  if (receipts.some((item) => bySeq.get(item.seq) !== item.digest))
    throw new AppError('CONFLICT', 'Edit does not match the saved sequence')
}
type SavedAnswer = { qid: string; o: string | null; f: boolean; v: boolean; t: number; s: number }

/** Read the cursor and answers in one snapshot, even for an unanswered session. */
export async function savedState(ctx: Ctx, sessionId: string) {
  const rows = await ctx.db
    .select({ seq: sessions.lastSeq, status: sessions.status, answer: sessionAnswers })
    .from(sessions)
    .leftJoin(sessionAnswers, eq(sessionAnswers.sessionId, sessions.id))
    .where(eq(sessions.id, sessionId))
  const session = rows[0]
  if (!session) throw new AppError('NOT_FOUND', 'Session not found')
  const answers: SavedAnswer[] = []
  for (const { answer: a } of rows)
    if (a) answers.push({ qid: a.questionId, o: a.optionId, f: a.flagged, v: a.visited, t: a.timeMs, s: a.seq })
  return { seq: session.seq, status: session.status, answers }
}

// Called under the transport's session lock. One implicit PostgreSQL transaction per run of edits:
// fence stale writers on the session row, merge only touched fields and return the committed cache values.
// In particular, a flag after an interrupted cache update must not clear a saved option.
async function saveChanges(
  ctx: Ctx,
  sessionId: string,
  meta: HotMeta,
  changes: Map<string, AnswerChange>,
  receipts: Receipt[],
) {
  const seq = Math.max(...Array.from(changes.values(), (a) => a.seq))
  const rows = await ctx.db.execute<SavedAnswer>(sql`
    with advanced as (
      update app.sessions set last_seq = ${seq}
      where id = ${sessionId} and status = 'active' and last_seq <= ${meta.lastSeq}
      returning id
    ), recorded as (
      insert into app.session_edit_receipts (session_id, seq, digest)
      select id, seq, digest from advanced cross join
        jsonb_to_recordset(${JSON.stringify(receipts)}::jsonb) as r(seq int, digest text)
    ), edits as (
      select * from jsonb_to_recordset(${JSON.stringify([...changes.values()])}::jsonb)
        as e(qid uuid, seq int, opt uuid, flagged boolean, elapsed int)
    )
    insert into app.session_answers as a (session_id, question_id, option_id, flagged, time_ms, seq)
    select id, qid, opt, coalesce(flagged, false), coalesce(elapsed, 0), seq from advanced cross join edits
    on conflict (session_id, question_id) do update set
      option_id = case when (select elapsed from edits where qid = excluded.question_id) is null
                       then a.option_id else excluded.option_id end,
      flagged = coalesce((select flagged from edits where qid = excluded.question_id), a.flagged),
      visited = true, time_ms = greatest(a.time_ms, excluded.time_ms), seq = excluded.seq, updated_at = now()
    returning question_id as qid, option_id as o, flagged as f, visited as v, time_ms as t, seq as s
  `)
  if (!rows.length) {
    // A previous attempt may have committed but lost its reply. Repair from the authoritative rows
    // before reconnect/replay; never overwrite a committed sequence with a different payload.
    const saved = await savedState(ctx, sessionId)
    if (saved.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This exam session has ended')
    await cacheAnswers(ctx, sessionId, saved.answers, saved.seq)
    if (saved.seq !== seq) throw new AppError('CONFLICT', 'Session changed, retry')
    await verifyReplay(ctx, sessionId, receipts)
  } else await cacheAnswers(ctx, sessionId, rows, seq)
  meta.lastSeq = seq
  changes.clear()
  receipts.length = 0
}

async function cacheAnswers(ctx: Ctx, sessionId: string, rows: SavedAnswer[], seq: number) {
  const m = ctx.redis.multi()
  if (rows.length)
    m.hset(K.answers(sessionId), Object.fromEntries(rows.map(({ qid, ...a }) => [qid, JSON.stringify(a)])))
  m.hset(K.meta(sessionId), 'lastSeq', String(seq))
  const replies = await m.exec()
  if (!replies || replies.some(([err]) => err)) throw new Error('Session cache update failed')
}

export async function processMessages(
  ctx: Ctx,
  sessionId: string,
  meta: HotMeta,
  msgs: StateMessage[],
  ip: string,
): Promise<ProcessResult> {
  const res: ProcessResult = { acks: [], out: [] }
  assertWritable(meta)
  // Read independent keys together under the session lock. Heartbeats need no paper.
  const needsPaper = msgs.some((m) => m.seq > meta.lastSeq && (m.t === 'answer' || m.t === 'flag' || m.t === 'nav'))
  const [pending, paper] = await Promise.all([
    ctx.redis.exists(K.pendingFinal(sessionId)),
    needsPaper ? getPaper(ctx, sessionId) : [],
  ])
  // D-19: no writes or acknowledgments while a policy decision is pending.
  if (pending) throw new PendingDecisionError()
  if (isPastGrace(meta)) throw new AppError('SESSION_EXPIRED', 'Time is up')
  const byQid = new Map(paper.map((p) => [p.qid, p]))
  const now = Date.now()
  const changes = new Map<string, AnswerChange>()
  // Both transports deliver ordered batches. Bind each individual edit, even when
  // several edits to one question collapse into one session_answers upsert.
  const receipts: Receipt[] = []
  const replays: Receipt[] = []
  for (const [i, msg] of msgs.entries()) {
    if (i && msg.seq <= msgs[i - 1]!.seq) throw new AppError('CONFLICT', 'Expected unique increasing sequences')
    if (msg.seq <= meta.lastSeq && (msg.t === 'answer' || msg.t === 'flag' || msg.t === 'nav'))
      replays.push({ seq: msg.seq, digest: createHash('sha256').update(canonicalJson(msg)).digest('hex') })
  }
  await verifyReplay(ctx, sessionId, replays)

  for (const msg of msgs) {
    if (msg.seq <= meta.lastSeq) {
      res.acks.push(msg.seq)
      continue
    }
    if (msg.t === 'answer' || msg.t === 'flag' || msg.t === 'nav') {
      if (msg.t === 'nav' && !paper[msg.index]) throw new AppError('VALIDATION_FAILED', 'Invalid question index')
      const qid = msg.t === 'nav' ? paper[msg.index]!.qid : msg.qid
      const item = byQid.get(qid)
      if (!item) throw new AppError('VALIDATION_FAILED', 'Question is not part of this paper')
      const change = changes.get(qid) ?? { qid, seq: msg.seq }
      change.seq = msg.seq
      if (msg.t === 'answer') {
        if (msg.opt !== null && !item.optionOrder.includes(msg.opt))
          throw new AppError('VALIDATION_FAILED', 'Option is not part of this question')
        change.opt = msg.opt
        change.elapsed = Math.max(change.elapsed ?? 0, msg.timeMs)
      } else if (msg.t === 'flag') change.flagged = msg.on
      else await ctx.redis.hset(K.meta(sessionId), 'index', String(msg.index))
      changes.set(qid, change)
      receipts.push({ seq: msg.seq, digest: createHash('sha256').update(canonicalJson(msg)).digest('hex') })
      res.acks.push(msg.seq)
      continue
    }
    // Never let a heartbeat or policy event advance the replay cursor past an uncommitted edit.
    if (changes.size) await saveChanges(ctx, sessionId, meta, changes, receipts)
    switch (msg.t) {
      case 'hb': {
        // Pending edits have already committed. Advance the heartbeat cursor in the same write.
        const replies = await ctx.redis
          .multi()
          .hset(K.meta(sessionId), 'lastHb', String(now), 'lastSeq', String(msg.seq))
          .zadd(K.active, now, sessionId)
          .pexpire(K.socket(sessionId), 20_000)
          .exec()
        if (!replies || replies.some(([err]) => err)) throw new Error('Heartbeat cache update failed')
        meta.lastHb = now
        meta.lastSeq = msg.seq
        res.out.push({
          t: 'time',
          serverTime: new Date(now).toISOString(),
          deadline: new Date(meta.deadline).toISOString(),
        })
        res.acks.push(msg.seq)
        continue
      }
      case 'event': {
        const decision = await recordClientEvent(ctx, sessionId, meta, {
          type: msg.type,
          seq: msg.seq,
          clientTs: msg.clientTs,
          data: msg.data,
          ip,
        })
        res.out.push(...decision.out)
        if (decision.terminate) {
          res.acks.push(msg.seq)
          await bumpSeq(ctx, sessionId, meta, msg.seq)
          res.terminate = decision.terminate
          return res
        }
        break
      }
    }
    await bumpSeq(ctx, sessionId, meta, msg.seq)
    res.acks.push(msg.seq)
  }
  if (changes.size) await saveChanges(ctx, sessionId, meta, changes, receipts)
  return res
}

async function bumpSeq(ctx: Ctx, sessionId: string, meta: HotMeta, seq: number) {
  meta.lastSeq = seq
  await ctx.redis.hset(K.meta(sessionId), 'lastSeq', String(seq))
}

export type PendingStatus = 'terminated' | 'disqualified'

// Sets the pending decision only if absent or the new status is stronger (disqualified > terminated).
const RECORD_PENDING = `
local cur = redis.call('get', KEYS[1])
if cur then
  local ok, d = pcall(cjson.decode, cur)
  if ok and type(d) == 'table' and d.status == 'disqualified' then return 0 end
  if ok and type(d) == 'table' and d.status == 'terminated' and ARGV[2] ~= 'disqualified' then return 0 end
end
redis.call('set', KEYS[1], ARGV[1], 'EX', tonumber(ARGV[3]))
return 1`

/** D-19: a policy decision that could not be applied yet. Survives until `finalizeSession` applies it (kept here, not in finalize.ts, to avoid an import cycle) (TTL 6 h). */
export async function recordPendingFinal(ctx: Ctx, sessionId: string, status: PendingStatus, reason: string) {
  await ctx.redis.eval(
    RECORD_PENDING,
    1,
    K.pendingFinal(sessionId),
    JSON.stringify({ status, reason }),
    status,
    6 * 3600,
  )
}

export async function getPendingFinal(
  ctx: Ctx,
  sessionId: string,
): Promise<{ status: PendingStatus; reason: string } | null> {
  const raw = await ctx.redis.get(K.pendingFinal(sessionId))
  if (!raw) return null
  try {
    const d = JSON.parse(raw) as { status?: string; reason?: string }
    return d.status === 'terminated' || d.status === 'disqualified'
      ? { status: d.status, reason: String(d.reason ?? '') }
      : null
  } catch {
    return null
  }
}

const WARN_TEXT: Record<string, string> = {
  tab_hidden: 'You left the exam tab.',
  focus_lost: 'The exam window lost focus.',
  fullscreen_exit: 'You exited fullscreen.',
  viewport_shrunk: 'The exam window was resized or split.',
  screenshot_attempt: 'A screenshot attempt was detected.',
  devtools: 'Developer tools were detected.',
  dom_injection: 'A browser extension or injected content was detected.',
  multi_device: 'Your exam was opened on another device or tab.',
  clipboard: 'Copy and paste are not allowed.',
  context_menu: 'Right-click is disabled during the exam.',
  blocked_key: 'That keyboard shortcut is disabled during the exam.',
  scrape_suspected: 'Unusual question access was detected.',
}

/** Records one client (or server-detected) event, applies the violation policy and returns what to tell the client. */
export async function recordClientEvent(
  ctx: Ctx,
  sessionId: string,
  meta: HotMeta,
  e: {
    type: string
    seq?: number | null
    clientTs?: number | null
    data?: Record<string, unknown>
    ip?: string
    source?: 'client' | 'server'
  },
): Promise<{ out: ServerMessage[]; terminate?: ProcessResult['terminate'] }> {
  const out: ServerMessage[] = []
  if (!isViolationType(e.type)) {
    // Informational events are logged only when they're on the known list; others are dropped.
    if (
      [
        'integrity_agreed',
        'fullscreen_entered',
        'fullscreen_unsupported',
        'focus_regained',
        'visible',
        'online',
        'offline',
        'warning_shown',
      ].includes(e.type)
    )
      await appendEvent(ctx, sessionId, meta, { type: e.type, seq: e.seq, clientTs: e.clientTs, payload: e.data })
    return { out }
  }
  const counts = await getCounts(ctx, sessionId)
  const durationMs = typeof e.data?.durationMs === 'number' ? e.data.durationMs : undefined
  const d = applyViolation(counts, e.type, meta.policy, { durationMs })
  if (d.action === 'none') return { out }

  await appendEvent(ctx, sessionId, meta, {
    type: e.type,
    seq: e.seq,
    clientTs: e.clientTs,
    payload: {
      ...e.data,
      source: e.source ?? 'client',
      action: d.action,
      count: d.counts[e.type],
      riskScore: d.riskScore,
    },
  })
  await ctx.redis.multi().hset(K.counts(sessionId), e.type, String(d.counts[e.type])).sadd(K.dirty, sessionId).exec()
  await publishToConsole(ctx, meta.examId, {
    t: 'alert',
    kind: 'violation',
    sessionId,
    type: e.type,
    action: d.action,
    riskLevel: d.riskLevel,
    count: d.counts[e.type],
  })

  const remaining = d.remaining as Record<string, number>
  if (d.action === 'terminate') {
    const terminate = {
      reason: `Auto-terminated: ${d.reason}`,
      status: meta.policy.afterTerminate === 'disqualify' ? ('disqualified' as const) : ('terminated' as const),
    }
    // D-19: record the decision INSIDE the caller's lock so no other socket/REST/replica write can be acked before it exists.
    await recordPendingFinal(ctx, sessionId, terminate.status, terminate.reason)
    return { out, terminate }
  }
  if (d.action === 'warn' || d.action === 'final_warn') {
    const left = remaining[e.type]
    const base = WARN_TEXT[e.type] ?? 'An integrity rule was triggered.'
    const msg =
      d.action === 'final_warn'
        ? `${base} This is your final warning — one more and your exam will be terminated.`
        : left !== undefined
          ? `${base} ${left} more ${left === 1 ? 'time' : 'times'} will end your exam.`
          : `${base} This has been recorded.`
    out.push({ t: 'warn', message: msg, level: d.action === 'final_warn' ? 'final' : 'warning', remaining })
  }
  out.push({ t: 'policy', remaining })
  return { out }
}

export async function remainingFor(ctx: Ctx, sessionId: string, meta: HotMeta) {
  return remainingAllowance(await getCounts(ctx, sessionId), meta.policy) as Record<string, number>
}

/**
 * Reconnect decision (§12.5). Called on every `hello` and on REST resume. Returns the decision; the caller
 * finalizes the session when it is `disqualified`.
 */
export async function checkReconnect(ctx: Ctx, sessionId: string, meta: HotMeta, clientGapSec: number | null) {
  if (!meta.offline) return { decision: 'online' as const, gapSec: 0 }
  const now = Date.now()
  const serverGapSec = Math.round((now - (meta.offlineAt || meta.lastHb)) / 1000)
  const adminAllowed = (await ctx.redis.exists(K.allow(sessionId))) === 1
  const r = decideReconnect({
    serverGapSec,
    clientGapSec,
    reconnectLimitSec: meta.reconnectLimitSec,
    adminAllowed,
    totalOfflineSec: meta.offlineTotalSec,
    maxTotalOfflineSec: meta.maxTotalOfflineSec,
  })
  if (meta.disconnectId)
    await ctx.db
      .update(disconnects)
      .set({ onlineAt: new Date(now), serverGapSec, clientGapSec: clientGapSec ?? null, decision: r.decision })
      .where(eq(disconnects.id, meta.disconnectId))
  if (r.decision !== 'disqualified') {
    meta.offline = false
    meta.offlineTotalSec += r.gapSec
    await ctx.redis.hset(K.meta(sessionId), {
      offline: '0',
      offlineAt: '0',
      disconnectId: '',
      offlineTotalSec: String(meta.offlineTotalSec),
      lastHb: String(now),
    })
    await ctx.db
      .update(sessions)
      .set({ offlineTotalSec: meta.offlineTotalSec, resumeCount: sql`${sessions.resumeCount} + 1` })
      .where(eq(sessions.id, sessionId))
    await appendEvent(ctx, sessionId, meta, { type: 'resumed', payload: { gapSec: r.gapSec, decision: r.decision } })
    await publishToConsole(ctx, meta.examId, {
      t: 'alert',
      kind: 'reconnected',
      sessionId,
      gapSec: r.gapSec,
      decision: r.decision,
    })
  }
  return r
}

/** One question for the candidate (§11.2). Never selects is_correct or the explanation. */
export async function questionForCandidate(
  ctx: Ctx,
  sessionId: string,
  index: number,
  opts: { imageMode?: boolean } = {},
) {
  const paper = await getPaper(ctx, sessionId)
  const item = paper[index]
  if (!item) throw new AppError('NOT_FOUND', 'Question not found')
  const cacheKey = K.question(item.qid, item.version)
  let cached = await ctx.redis.get(cacheKey)
  if (!cached)
    cached = await singleFlight(cacheKey, async () => {
      // Fetch only candidate-visible fields. The paper determines option order below.
      const [q] = await ctx.db
        .select({
          stem: questions.stem,
          imageKey: questions.imageKey,
          options: sql<Record<string, string>>`coalesce(jsonb_object_agg(${questionOptions.id}, ${questionOptions.text})
            filter (where ${questionOptions.id} is not null), '{}'::jsonb)`,
        })
        .from(questions)
        .leftJoin(questionOptions, eq(questionOptions.questionId, questions.id))
        .where(eq(questions.id, item.qid))
        .groupBy(questions.id)
      if (!q) throw new AppError('NOT_FOUND', 'Question not found')
      const v = JSON.stringify(q)
      await ctx.redis.set(cacheKey, v, 'EX', 3600)
      return v
    })
  const content = JSON.parse(cached) as { stem: string; imageKey?: string | null; options: Record<string, string> }
  const ansRaw = await ctx.redis.hget(K.answers(sessionId), item.qid)
  const ans = ansRaw ? (JSON.parse(ansRaw) as HotAnswer) : null
  const imageMode = opts.imageMode ?? false
  return {
    index,
    qid: item.qid,
    section: item.section,
    stem: imageMode ? '' : content.stem,
    options: item.optionOrder.map((id, i) => ({
      id,
      label: 'ABCD'[i] ?? String(i + 1),
      text: imageMode ? '' : (content.options[id] ?? ''),
    })),
    selected: ans?.o ?? null,
    flagged: ans?.f ?? false,
    imageUrl: content.imageKey && ctx.storage.enabled ? await ctx.storage.presignGet(content.imageKey, 600) : null,
    imageMode,
  }
}

/** Raw stem + permuted options for the server-side renderer (render_mode = image). */
export async function questionContent(ctx: Ctx, sessionId: string, index: number) {
  const q = await questionForCandidate(ctx, sessionId, index)
  const item = (await getPaper(ctx, sessionId))[index]!
  const content = JSON.parse((await ctx.redis.get(K.question(item.qid, item.version)))!) as {
    stem: string
    options: Record<string, string>
  }
  return { stem: content.stem, options: q.options.map((o) => ({ label: o.label, text: content.options[o.id] ?? '' })) }
}

/** Correct option per paper question — staff/system path only (scoring). */
export async function answerKey(ctx: Ctx, qids: string[]) {
  if (qids.length === 0) return new Map<string, string>()
  const rows = await ctx.db
    .select({ qid: questionOptions.questionId, id: questionOptions.id })
    .from(questionOptions)
    .where(and(inArray(questionOptions.questionId, qids), eq(questionOptions.isCorrect, true)))
  return new Map(rows.map((r) => [r.qid, r.id]))
}

export function riskOf(counts: Record<string, number>, policy: ViolationPolicy) {
  const score = riskScore(counts, policy)
  return { score, level: riskLevel(score) }
}

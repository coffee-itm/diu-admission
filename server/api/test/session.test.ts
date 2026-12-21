import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq, examSlots, exams, notifications, questions, results, sessionAnswers, sessionEvents, sql } from '@diu/db'
import { expireOverdue, flushDirty, flushServed, markOffline } from '../src/core/finalize'
import { executeRelease } from '../src/core/release'
import { K } from '../src/core/keys'
import {
  candidate,
  createAdmin,
  http,
  openExam,
  sessionRow,
  setupApp,
  signer,
  startSession,
  type TestEnv,
} from './helpers'

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
let exam: { examId: string; slotId: string }
let explanations: string[]

beforeAll(async () => {
  env = await setupApp()
  admin = await createAdmin(env)
  exam = await openExam(env, admin.token, { reconnectLimitSec: 120 })
  explanations = (
    await env.ctx.db
      .select({ e: questions.explanation })
      .from(questions)
      .where(sql`${questions.explanation} <> ''`)
  )
    .map((r) => r.e)
    .filter((e) => e.length > 12)
})
afterAll(async () => env.close())

const FORBIDDEN_KEYS = /"(isCorrect|is_correct|correctOptionId|correct_option|explanation|correctIndex)"/

function assertNoKey(raw: string) {
  expect(raw).not.toMatch(FORBIDDEN_KEYS)
  for (const e of explanations) expect(raw.includes(e)).toBe(false)
}

it('flushes multiple question exposure counters in one batch without double counting', async () => {
  const { db } = env.ctx
  const redis = env.ctx.redis.duplicate({ keyPrefix: 'test:exposure:' })
  const ctx = { ...env.ctx, redis }
  const read = () =>
    db.select({ id: questions.id, n: questions.servedCount }).from(questions).orderBy(questions.id).limit(2)
  const before = await read()
  expect(before).toHaveLength(2)
  try {
    await redis.hset(K.served, { [before[0]!.id]: 3, [before[1]!.id]: 2 })
    expect(await flushServed(ctx)).toBe(2)
    expect(await flushServed(ctx)).toBe(0)
  } finally {
    redis.disconnect()
  }
  expect(await read()).toEqual(before.map((q, i) => ({ id: q.id, n: q.n + (i === 0 ? 3 : 2) })))
})

describe('session start + answer-key secrecy (R-021)', () => {
  it('scans every candidate-reachable response for key material', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    expect(s.items).toHaveLength(5)
    expect(s.sessionKey).toBeTruthy()
    const raws: string[] = []
    const grab = async (p: Promise<{ raw: string; status: number }>) => {
      const r = await p
      raws.push(r.raw)
      return r
    }
    await grab(
      c.h.post(
        '/v1/sessions',
        { examId: exam.examId, deviceId: 'device-aaaaaaaa', declarationAccepted: true },
        c.token,
      ),
    )
    await grab(c.h.get('/v1/sessions/current', c.token))
    for (let i = 0; i < s.items.length; i++) {
      const q = await grab(c.h.get(`/v1/sessions/${s.sessionId}/questions/${i}`, c.token))
      expect(q.status).toBe(200)
    }
    await grab(c.h.get('/v1/candidate/dashboard', c.token))
    await grab(c.h.get('/v1/candidate/exams', c.token))
    await grab(c.h.get('/v1/me', c.token))
    const sig = signer(s.sessionKey)
    await grab(
      c.h.patch(
        `/v1/sessions/${s.sessionId}/state`,
        { messages: [sig.next({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: true })] },
        c.token,
      ),
    )
    await grab(c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token))
    await grab(c.h.get('/v1/candidate/result', c.token))
    for (const r of raws) assertNoKey(r)
  })

  it('candidates cannot reach staff routes or other sessions', async () => {
    const a = await candidate(env)
    const b = await candidate(env)
    const sa = await startSession(env, a, exam.examId, exam.slotId)
    expect((await b.h.get(`/v1/sessions/${sa.sessionId}/questions/0`, b.token)).status).toBe(404)
    for (const url of [
      '/v1/questions',
      `/v1/exams/${exam.examId}`,
      `/v1/results?exam=${exam.examId}`,
      `/v1/live/exams/${exam.examId}/sessions`,
      `/v1/integrity/sessions?exam=${exam.examId}`,
      '/v1/audit',
    ]) {
      expect((await a.h.get(url, a.token)).status).toBe(403)
    }
  })

  it('single attempt: a finished session cannot be restarted', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    await c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)
    const again = await c.h.post(
      '/v1/sessions',
      { examId: exam.examId, deviceId: 'device-aaaaaaaa', declarationAccepted: true },
      c.token,
    )
    expect(again.body.error.code).toBe('ALREADY_ATTEMPTED')
  })
})

describe('signed state messages, seq and autosave (R-022)', () => {
  it('acks exact retries, rejects bad MACs and conflicting replays, validates options', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const sig = signer(s.sessionKey)
    const m1 = sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[2].id, timeMs: 4000 })
    const r1 = await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [m1] }, c.token)
    expect(r1.body.data.acks).toEqual([1])
    // Forged MAC
    const forged = {
      p: JSON.stringify({ t: 'answer', seq: 2, qid: q0.qid, opt: q0.options[0].id, timeMs: 1 }),
      mac: 'AAAA',
    }
    expect((await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [forged] }, c.token)).status).toBe(403)
    // Only the original edit may be acknowledged at this sequence.
    const replay = sig.withSeq({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 1 }, 1)
    expect((await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [m1] }, c.token)).body.data.acks).toEqual([
      1,
    ])
    expect((await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [replay] }, c.token)).status).toBe(409)
    expect((await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data.selected).toBe(
      q0.options[2].id,
    )
    // Option from another question
    const q1 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/1`, c.token)).body.data
    const wrongOpt = sig.next({ t: 'answer', qid: q0.qid, opt: q1.options[0].id, timeMs: 1 })
    expect((await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [wrongOpt] }, c.token)).status).toBe(400)
    // Flag + flush to Postgres
    await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'flag', qid: q1.qid, on: true })] },
      c.token,
    )
    await flushDirty(env.ctx)
    const rows = await env.ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, s.sessionId))
    expect(rows.find((r) => r.questionId === q0.qid)?.optionId).toBe(q0.options[2].id)
    expect(rows.find((r) => r.questionId === q1.qid)?.flagged).toBe(true)
  })

  it('recovers the acknowledged batch immediately after Valkey loss, before any worker flush', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const sig = signer(s.sessionKey)
    const saved = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      {
        messages: [
          sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[1].id, timeMs: 5000 }),
          sig.next({ t: 'flag', qid: q0.qid, on: true }),
        ],
      },
      c.token,
    )
    expect(saved.body.data.acks).toEqual([1, 2])
    await env.ctx.redis.del(K.meta(s.sessionId), K.answers(s.sessionId), K.paper(s.sessionId), K.counts(s.sessionId))
    const state = await c.h.get('/v1/sessions/current', c.token)
    expect(state.body.data.items[0].optionId).toBe(q0.options[1].id)
    expect(state.body.data.items[0].flagged).toBe(true)
    expect(state.body.data.lastSeq).toBe(2)
    assertNoKey(state.raw)
  })

  it('does not skip a failed REST edit behind a heartbeat and accepts the same batch on retry', async () => {
    const c = await candidate(env)
    const { sessionId, sessionKey } = await startSession(env, c, exam.examId, exam.slotId)
    const q = (await c.h.get(`/v1/sessions/${sessionId}/questions/0`, c.token)).body.data
    const sig = signer(sessionKey)
    const messages = [
      sig.next({ t: 'answer', qid: q.qid, opt: q.options[0].id, timeMs: 2000 }),
      sig.next({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: true }),
    ]
    const save = () => c.h.patch(`/v1/sessions/${sessionId}/state`, { messages }, c.token)
    const spy = vi.spyOn(env.ctx.db, 'execute').mockRejectedValueOnce(new Error('save failed'))
    try {
      const failed = await save()
      expect(failed.status).toBeGreaterThanOrEqual(500)
      expect(failed.body.data?.acks).toBeUndefined()
    } finally {
      spy.mockRestore()
    }
    expect((await sessionRow(env, sessionId)).lastSeq).toBe(0)
    expect((await c.h.get('/v1/sessions/current', c.token)).body.data.lastSeq).toBe(0)
    expect((await save()).body.data.acks).toEqual([1, 2])
    const [row] = await env.ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, sessionId))
    expect(row).toMatchObject({ seq: 1, optionId: q.options[0].id })
  })

  it('repairs a stale cache on retry without letting a dirty flush regress the committed cursor', async () => {
    const c = await candidate(env)
    const { sessionId, sessionKey } = await startSession(env, c, exam.examId, exam.slotId)
    const q = (await c.h.get(`/v1/sessions/${sessionId}/questions/0`, c.token)).body.data
    const sig = signer(sessionKey)
    const answer = { t: 'answer', qid: q.qid, opt: q.options[0].id, timeMs: 5000 }
    const patch = (message: ReturnType<typeof sig.next>) =>
      c.h.patch(`/v1/sessions/${sessionId}/state`, { messages: [message] }, c.token)
    expect((await patch(sig.next(answer))).body.data.acks).toEqual([1])
    // Simulate interruption after PostgreSQL commit but before the hot cache was refreshed.
    await env.ctx.redis.hset(K.meta(sessionId), 'lastSeq', '0')
    await env.ctx.redis.del(K.answers(sessionId))
    await env.ctx.redis.sadd(K.dirty, sessionId)
    await flushDirty(env.ctx)
    expect((await sessionRow(env, sessionId)).lastSeq).toBe(1)
    expect((await patch(sig.withSeq({ ...answer, opt: null }, 1))).status).toBe(409)
    expect((await patch(sig.withSeq(answer, 1))).body.data.acks).toEqual([1])
    const state = await c.h.get('/v1/sessions/current', c.token)
    expect(state.body.data.items[0].optionId).toBe(answer.opt)
    expect(state.body.data.lastSeq).toBe(1)
  })
})

describe('submit, scoring and withheld results (R-023, R-030)', () => {
  it('submit persists pending messages before finalizing and retries after a transient write failure', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const msg = signer(s.sessionKey).next({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 3000 })
    const spy = vi.spyOn(env.ctx.db, 'execute').mockRejectedValueOnce(new Error('save failed'))
    try {
      const failed = await c.h.post(`/v1/sessions/${s.sessionId}/submit`, { messages: [msg] }, c.token)
      expect(failed.status).toBeGreaterThanOrEqual(500)
    } finally {
      spy.mockRestore()
    }
    expect((await sessionRow(env, s.sessionId)).status).toBe('active')
    expect(
      await env.ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, s.sessionId)),
    ).toHaveLength(0)
    const retry = await c.h.post(`/v1/sessions/${s.sessionId}/submit`, { messages: [msg] }, c.token)
    expect(retry.status).toBe(200)
    expect(retry.body.data).toMatchObject({ submitted: true, status: 'submitted' })
    const [row] = await env.ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, s.sessionId))
    expect(row).toMatchObject({ seq: 1, optionId: q0.options[0].id })
    const [r] = await env.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))
    expect(r!.totalQuestions).toBe(5)
  })

  it('submit is idempotent, result is withheld, candidate gets 403 RESULT_WITHHELD until release', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    for (let i = 0; i < 5; i++) {
      const q = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/${i}`, c.token)).body.data
      await c.h.patch(
        `/v1/sessions/${s.sessionId}/state`,
        { messages: [sig.next({ t: 'answer', qid: q.qid, opt: q.options[0].id, timeMs: 6000 })] },
        c.token,
      )
    }
    const sub = await c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)
    expect(sub.body.data).toMatchObject({ submitted: true, status: 'submitted' })
    expect((await c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)).body.data.submitted).toBe(true)
    const [r] = await env.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))
    expect(r!.status).toBe('withheld')
    expect(r!.totalQuestions).toBe(5)
    const withheld = await c.h.get('/v1/candidate/result', c.token)
    expect(withheld.status).toBe(403)
    expect(withheld.body.error.code).toBe('RESULT_WITHHELD')
    expect(withheld.body.error.details.releaseAt).toBeTruthy()
    expect(withheld.raw).not.toMatch(/percentage|totalScore|eligibility|sectionScores/)
    const dash = await c.h.get('/v1/candidate/dashboard', c.token)
    expect(dash.raw).not.toMatch(/percentage|totalScore|ELIGIBLE/)
    // Answers after submit are refused.
    expect(
      (
        await c.h.patch(
          `/v1/sessions/${s.sessionId}/state`,
          { messages: [sig.next({ t: 'hb', clientTs: 1, focused: true, visible: true, fullscreen: true })] },
          c.token,
        )
      ).body.error.code,
    ).toBe('SESSION_TERMINATED')
  })

  it('deadline + 30 s grace boundary', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    const hb = () => sig.next({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: true })
    await env.ctx.redis.hset(K.meta(s.sessionId), 'deadline', String(Date.now() - 29_000))
    expect((await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [hb()] }, c.token)).status).toBe(200)
    await env.ctx.redis.hset(K.meta(s.sessionId), 'deadline', String(Date.now() - 31_000))
    const late = await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [hb()] }, c.token)
    expect(late.body.error.code).toBe('SESSION_EXPIRED')
    expect((await sessionRow(env, s.sessionId)).status).toBe('expired')
  })

  it('expiry sweep finalizes overdue sessions with saved answers', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    await env.ctx.db.execute(
      sql`update app.sessions set deadline_at = now() - interval '1 minute', started_at = now() - interval '40 minutes' where id = ${s.sessionId}`,
    )
    await expireOverdue(env.ctx)
    expect((await sessionRow(env, s.sessionId)).status).toBe('expired')
    const [r] = await env.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))
    expect(r!.status).toBe('withheld')
  })
})

describe('violation policy enforcement (R-024)', () => {
  it('tab_hidden: warn, warn, final warning, terminate — server recounts, client counters ignored', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    const ev = (data: Record<string, unknown> = {}) =>
      sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: { ...data, clientCount: 0 } })
    const levels: string[] = []
    for (let i = 0; i < 3; i++) {
      const r = await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [ev()] }, c.token)
      levels.push(r.body.data.messages.find((m: { t: string }) => m.t === 'warn')?.level)
    }
    expect(levels).toEqual(['warning', 'warning', 'final'])
    const last = await c.h.patch(`/v1/sessions/${s.sessionId}/state`, { messages: [ev()] }, c.token)
    expect(last.body.data.messages.at(-1).t).toBe('terminated')
    const row = await sessionRow(env, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.violationCounts.tab_hidden).toBe(4)
    const [r] = await env.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))
    expect(r!.integrityStatus).toBe('pending_review')
    const events = await env.ctx.db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, s.sessionId))
    expect(events.filter((e) => e.type === 'tab_hidden')).toHaveLength(4)
    // Hash chain intact and append-only enforced by the database.
    await expect(
      env.ctx.db.execute(sql`update app.session_events set type = 'x' where session_id = ${s.sessionId}`),
    ).rejects.toThrow()
    const detail = await http(env.app, { client: 'console' }).get(`/v1/integrity/sessions/${s.sessionId}`, admin.token)
    expect(detail.body.data.chainOk).toBe(true)
  })

  it('automation is critical: terminates immediately; short focus losses are ignored', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    const short = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'event', type: 'focus_lost', clientTs: Date.now(), data: { durationMs: 500 } })] },
      c.token,
    )
    expect(short.body.data.messages).toEqual([])
    const r = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'event', type: 'automation', clientTs: Date.now(), data: {} })] },
      c.token,
    )
    expect(r.body.data.messages.at(-1).t).toBe('terminated')
  })
})

describe('reconnect window (R-025)', () => {
  const offlineFor = async (sessionId: string, seconds: number) => {
    await env.ctx.redis.hset(K.meta(sessionId), 'lastHb', String(Date.now() - 20_000))
    await env.ctx.redis.zadd(K.active, Date.now() - 20_000, sessionId)
    await markOffline(env.ctx)
    expect(await env.ctx.redis.hget(K.meta(sessionId), 'offline')).toBe('1')
    await env.ctx.redis.hset(K.meta(sessionId), 'offlineAt', String(Date.now() - seconds * 1000))
  }
  it.each([
    [119, 200],
    [120, 200],
    [122, 403],
  ])('offline %ss with a 120 s limit → HTTP %s', async (gap, status) => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    await offlineFor(s.sessionId, gap)
    const r = await c.h.post(
      '/v1/sessions',
      { examId: exam.examId, deviceId: 'device-bbbbbbbb', declarationAccepted: true },
      c.token,
    )
    expect(r.status).toBe(status)
    if (status === 403) {
      expect(r.body.error.code).toBe('RECONNECT_WINDOW_EXCEEDED')
      expect((await sessionRow(env, s.sessionId)).status).toBe('disqualified')
    } else expect(r.body.data.resumed).toBe(true)
  })
  it('admin allow-reconnect overrides the limit', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    await offlineFor(s.sessionId, 600)
    const h = http(env.app, { client: 'console' })
    expect(
      (
        await h.post(
          `/v1/live/sessions/${s.sessionId}/allow-reconnect`,
          { reason: 'ISP outage in Mirpur' },
          admin.token,
        )
      ).status,
    ).toBe(200)
    const r = await c.h.post(
      '/v1/sessions',
      { examId: exam.examId, deviceId: 'device-aaaaaaaa', declarationAccepted: true },
      c.token,
    )
    expect(r.status).toBe(200)
  })
})

describe('live console actions (R-028)', () => {
  it('lists sessions with counters; extend, warn and terminate are audited', async () => {
    const c = await candidate(env)
    const s = await startSession(env, c, exam.examId, exam.slotId)
    const h = http(env.app, { client: 'console' })
    const live = await h.get(`/v1/live/exams/${exam.examId}/sessions`, admin.token)
    expect(live.body.data.counters.started).toBeGreaterThan(0)
    expect(live.body.data.sessions.find((x: { sessionId: string }) => x.sessionId === s.sessionId).status).toBe(
      'online',
    )
    const before = new Date(s.deadlineAt).getTime()
    const ext = await h.post(
      `/v1/live/sessions/${s.sessionId}/extend`,
      { minutes: 5, reason: 'Power cut in lab 3' },
      admin.token,
    )
    expect(new Date(ext.body.data.deadlineAt).getTime() - before).toBe(5 * 60_000)
    expect(
      (await h.post(`/v1/live/sessions/${s.sessionId}/warn`, { message: 'Eyes on your screen' }, admin.token)).status,
    ).toBe(200)
    expect(
      (await h.post(`/v1/live/sessions/${s.sessionId}/terminate`, { reason: 'Caught with notes' }, admin.token)).status,
    ).toBe(200)
    expect((await sessionRow(env, s.sessionId)).status).toBe('terminated')
    const audit = await h.get(`/v1/audit?entity=session&entityId=${s.sessionId}`, admin.token)
    expect(audit.body.data.map((a: { action: string }) => a.action).sort()).toEqual([
      'live.extend',
      'live.terminate',
      'live.warn',
    ])
  })
})

describe('scheduled release (R-031)', () => {
  it('flips every result, unlocks the portal and queues one email per candidate', async () => {
    const own = await openExam(env, admin.token)
    const cands = await Promise.all([0, 1, 2].map(() => candidate(env)))
    for (const c of cands) {
      const s = await startSession(env, c, own.examId, own.slotId)
      await c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)
    }
    // Time travel: the slot ended, release time arrived.
    await env.ctx.db
      .update(examSlots)
      .set({ startAt: new Date(Date.now() - 7200_000), endAt: new Date(Date.now() - 3600_000) })
      .where(eq(examSlots.id, own.slotId))
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, own.examId))
    const r = await executeRelease(env.ctx, own.examId, admin.id)
    expect(r.released).toBe(3)
    expect((await executeRelease(env.ctx, own.examId)).already).toBe(true)
    const res = await cands[0]!.h.get(`/v1/candidate/result?exam=${own.examId}`, cands[0]!.token)
    expect(res.status).toBe(200)
    expect(res.body.data).toMatchObject({ disqualified: false, totalQuestions: 5, eligibility: expect.any(String) })
    const notes = await env.ctx.db.select().from(notifications).where(eq(notifications.examId, own.examId))
    expect(notes).toHaveLength(3)
    const report = await http(env.app, { client: 'console' }).get(`/v1/exams/${own.examId}/release/report`, admin.token)
    expect(report.body.data.pending + report.body.data.sent).toBe(3)
  })
})

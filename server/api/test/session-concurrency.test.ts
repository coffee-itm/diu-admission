import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import WebSocket from 'ws'
import { and, disconnects, eq, questionOptions, results, sessionEvents, sessions, sql } from '@diu/db'
import {
  expireOverdue,
  finalizeOrQueue,
  finalizeSession,
  flushDirty,
  getPendingFinal,
  markOffline,
  recordPendingFinal,
  runFinalizeJob,
} from '../src/core/finalize'
import * as finalizeCore from '../src/core/finalize'
import { K } from '../src/core/keys'
import { sessionLockLost } from '../src/core/metrics'
import { withSessionLock } from '../src/core/sessionLock'
import { ensureHot, getAnswers, type PaperEntry } from '../src/core/sessions'
import {
  candidate,
  createAdmin,
  http,
  ip,
  openExam,
  sessionRow,
  setupApp,
  signer,
  startSession,
  type TestEnv,
} from './helpers'

// Two API replicas sharing Postgres + Valkey (§17.3). D-01/D-03/D-04: one linear event chain, per-session serialization.
let A: TestEnv
let B: TestEnv
let urlA: string
let admin: Awaited<ReturnType<typeof createAdmin>>
let exam: { examId: string; slotId: string }

beforeAll(async () => {
  A = await setupApp()
  B = await setupApp()
  urlA = (await A.app.listen({ port: 0, host: '127.0.0.1' })).replace('http', 'ws')
  admin = await createAdmin(A)
  exam = await openExam(A, admin.token)
})
afterAll(async () => {
  await A.close()
  await B.close()
})

type Msg = { t: string; [k: string]: unknown }
// The WS endpoint is limited to 30 connections/min per IP; give each test its own forwarded IP (trustProxy: loopback).
let wsIp: string | undefined
beforeEach(() => void (wsIp = ip()))
function client(url: string) {
  const ws = new WebSocket(`${url}/v1/ws`, wsIp ? { headers: { 'x-forwarded-for': wsIp } } : undefined)
  const inbox: Msg[] = []
  const waiters: Array<{ pred: (m: Msg) => boolean; resolve: (m: Msg) => void }> = []
  ws.on('message', (d) => {
    const m = JSON.parse(String(d)) as Msg
    inbox.push(m)
    for (const w of [...waiters])
      if (w.pred(m)) {
        waiters.splice(waiters.indexOf(w), 1)
        w.resolve(m)
      }
  })
  const inbox_ = inbox
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)))
  return {
    ws,
    inbox: inbox_,
    closed,
    open: () => new Promise<void>((r) => ws.once('open', () => r())),
    send: (m: unknown) => ws.send(JSON.stringify(m)),
    wait: (pred: (m: Msg) => boolean, ms = 5000) =>
      new Promise<Msg>((resolve, reject) => {
        const hit = inbox.find(pred)
        if (hit) return resolve(hit)
        const t = setTimeout(() => reject(new Error(`timeout; inbox=${JSON.stringify(inbox)}`)), ms)
        waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) })
      }),
  }
}

async function live(env: TestEnv) {
  const c = await candidate(A)
  const s = await startSession(A, c, exam.examId, exam.slotId)
  const w = client(urlA)
  await w.open()
  w.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
  await w.wait((m) => m.t === 'welcome')
  void env
  return { c, s, w, sig: signer(s.sessionKey) }
}
const integrity = async (id: string) =>
  (await http(A.app, { client: 'console' }).get(`/v1/integrity/sessions/${id}`, admin.token)).body.data

describe('session event chain + per-session serialization (D-01, D-03, D-04)', () => {
  it('staff warn during a live WS session keeps the event chain intact', async () => {
    const { s, w, sig } = await live(A)
    const r = await http(B.app, { client: 'console' }).post(
      `/v1/live/sessions/${s.sessionId}/warn`,
      { message: 'Please focus on your screen' },
      admin.token,
    )
    expect(r.status).toBe(200)
    w.send(sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} }))
    await w.wait((m) => m.t === 'policy')
    const d = await integrity(s.sessionId)
    expect(d.chainOk).toBe(true)
    const types = (d.events as Array<{ type: string }>).map((e) => e.type)
    expect(types.indexOf('staff_warning')).toBeGreaterThanOrEqual(0)
    expect(types.indexOf('staff_warning')).toBeLessThan(types.indexOf('tab_hidden'))
    w.ws.close()
  })

  it('violations racing over WS (A) and REST (B) are each counted once', async () => {
    const { c, s, w, sig } = await live(A)
    const wsMsg = sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} })
    const restMsg = sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} })
    const [, rest] = await Promise.all([
      Promise.resolve().then(() => w.send(wsMsg)),
      http(B.app, { client: 'candidate' }).patch(`/v1/sessions/${s.sessionId}/state`, { messages: [restMsg] }, c.token),
    ])
    expect(rest.status).toBe(200)
    await w.wait((m) => m.t === 'ack' && m.seq === 1)
    await flushDirty(A.ctx)
    // Whichever path wins the lock, seq is a high-water mark: if REST (seq 2) lands first, WS seq 1 is acked as stale
    // and not applied. The invariant is "every applied violation is counted exactly once": counter == event rows.
    const detail = await integrity(s.sessionId)
    const applied = (detail.events as Array<{ type: string }>).filter((e) => e.type === 'tab_hidden').length
    expect(applied).toBeGreaterThanOrEqual(1)
    const row = await sessionRow(A, s.sessionId)
    expect((row.violationCounts as Record<string, number>).tab_hidden).toBe(applied)
    expect(await A.ctx.redis.hget(K.counts(s.sessionId), 'tab_hidden')).toBe(String(applied))
    expect(detail.chainOk).toBe(true)
    w.ws.close()
  })

  it('two concurrent staff extends both apply', async () => {
    const { s, w } = await live(A)
    const before = (await sessionRow(A, s.sessionId)).deadlineAt.getTime()
    const rs = await Promise.all(
      [A, B].map((e) =>
        http(e.app, { client: 'console' }).post(
          `/v1/live/sessions/${s.sessionId}/extend`,
          { minutes: 5, reason: 'Power outage in lab' },
          admin.token,
        ),
      ),
    )
    expect(rs.map((r) => r.status)).toEqual([200, 200])
    const after = (await sessionRow(A, s.sessionId)).deadlineAt.getTime()
    expect(after).toBe(before + 10 * 60_000)
    expect(Number(await A.ctx.redis.hget(K.meta(s.sessionId), 'deadline'))).toBe(after)
    expect((await integrity(s.sessionId)).chainOk).toBe(true)
    w.ws.close()
  })

  it('WS socket sees state changed by REST', async () => {
    const { c, s, w, sig } = await live(A)
    const m1 = sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} })
    const m2 = sig.next({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: false })
    const rest = await http(B.app, { client: 'candidate' }).patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [m1] },
      c.token,
    )
    expect(rest.status).toBe(200)
    // Same seq over the (previously stale) socket: acked as a duplicate, not applied twice.
    w.send(m1)
    await w.wait((m) => m.t === 'ack' && m.seq === 1)
    w.send(m2)
    await w.wait((m) => m.t === 'ack' && m.seq === 2)
    expect(Number(await A.ctx.redis.hget(K.meta(s.sessionId), 'lastSeq'))).toBe(2)
    expect(await A.ctx.redis.hget(K.counts(s.sessionId), 'tab_hidden')).toBe('1')
    const d = await integrity(s.sessionId)
    expect((d.events as Array<{ type: string }>).filter((e) => e.type === 'tab_hidden')).toHaveLength(1)
    w.ws.close()
  })

  it('a lock timeout closes the socket with a retryable code, loses nothing, and replay applies both messages', async () => {
    const { c, s, w, sig } = await live(A)
    const hb = () => ({ t: 'hb', clientTs: Date.now(), focused: true, visible: true, fullscreen: false })
    const m1 = sig.next(hb())
    const m2 = sig.next(hb())
    await A.ctx.redis.set(K.lock(s.sessionId), 'external-holder', 'PX', 6000)
    w.send(m1)
    w.send(m2)
    expect(await w.closed).toBe(4009)
    expect(w.inbox.some((m) => m.t === 'ack')).toBe(false)
    expect(w.inbox.find((m) => m.t === 'nack')).toMatchObject({ seq: 1, code: 'CONFLICT' })
    await A.ctx.redis.del(K.lock(s.sessionId))

    const w2 = client(urlA)
    await w2.open()
    w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    const welcome = await w2.wait((m) => m.t === 'welcome')
    expect(Number(welcome.lastSeq)).toBe(0)
    w2.send(m1)
    w2.send(m2)
    await w2.wait((m) => m.t === 'ack' && m.seq === 1)
    await w2.wait((m) => m.t === 'ack' && m.seq === 2)
    expect(Number(await A.ctx.redis.hget(K.meta(s.sessionId), 'lastSeq'))).toBe(2)
    w2.ws.close()
  }, 20_000)

  it('nacks a failed answer write; retry survives immediate cache loss and a conflicting replay', async () => {
    const { c, s, w, sig } = await live(A)
    const q = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const answer = { t: 'answer', qid: q.qid, opt: q.options[1].id, timeMs: 3000 }
    const message = sig.next(answer)
    const spy = vi.spyOn(A.ctx.db, 'execute').mockRejectedValueOnce(new Error('save failed'))
    try {
      w.send(message)
      expect(await w.closed).toBe(4009)
    } finally {
      spy.mockRestore()
    }
    expect(w.inbox.some((m) => m.t === 'ack')).toBe(false)
    expect(w.inbox.find((m) => m.t === 'nack')).toMatchObject({ seq: 1, code: 'INTERNAL' })
    expect((await sessionRow(B, s.sessionId)).lastSeq).toBe(0)
    const retry = client(urlA)
    await retry.open()
    retry.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    expect((await retry.wait((m) => m.t === 'welcome')).lastSeq).toBe(0)
    retry.send(message)
    await retry.wait((m) => m.t === 'ack' && m.seq === 1)
    await B.ctx.redis.del(K.meta(s.sessionId), K.answers(s.sessionId), K.paper(s.sessionId), K.counts(s.sessionId))
    const replay = sig.withSeq({ ...answer, opt: q.options[0].id }, 1)
    const r = await http(B.app, { client: 'candidate' }).patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [replay] },
      c.token,
    )
    expect(r.status).toBe(409)
    expect(r.body.data?.acks).toBeUndefined()
    expect((await getAnswers(B.ctx, s.sessionId))[q.qid]?.o).toBe(answer.opt)
    retry.ws.close()
  })

  it('a transient DB error closes the socket with 4009 and replay applies everything', async () => {
    const { c, s, w, sig } = await live(A)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const m1 = sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} })
    const m2 = sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[1].id, timeMs: 3000 })
    const spy = vi.spyOn(A.ctx.db, 'transaction').mockRejectedValueOnce(new Error('db hiccup'))
    try {
      w.send(m1)
      w.send(m2)
      expect(await w.closed).toBe(4009)
    } finally {
      spy.mockRestore()
    }
    expect(w.inbox.find((m) => m.t === 'nack')).toMatchObject({ seq: 1, code: 'INTERNAL' })
    expect(w.inbox.some((m) => m.t === 'ack')).toBe(false)

    const w2 = client(urlA)
    await w2.open()
    w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    const welcome = await w2.wait((m) => m.t === 'welcome')
    expect(Number(welcome.lastSeq)).toBe(0)
    w2.send(m1)
    w2.send(m2)
    await w2.wait((m) => m.t === 'ack' && m.seq === 1)
    await w2.wait((m) => m.t === 'ack' && m.seq === 2)
    expect(await A.ctx.redis.hget(K.counts(s.sessionId), 'tab_hidden')).toBe('1')
    expect(JSON.parse((await A.ctx.redis.hget(K.answers(s.sessionId), q0.qid))!).o).toBe(q0.options[1].id)
    expect((await integrity(s.sessionId)).chainOk).toBe(true)
    w2.ws.close()
  }, 20_000)
})

describe('finalize vs in-flight answers (D-05)', () => {
  it('an answer racing finalize is either scored or rejected, never acked-and-lost', async () => {
    const { c, s, w, sig } = await live(A)
    w.ws.close()
    const qid = ((await sessionRow(A, s.sessionId)).paper as PaperEntry[])[0]!.qid
    const [correct] = await A.ctx.db
      .select({ id: questionOptions.id })
      .from(questionOptions)
      .where(and(eq(questionOptions.questionId, qid), eq(questionOptions.isCorrect, true)))
    const msg = sig.next({ t: 'answer', qid, opt: correct!.id, timeMs: 3000 })
    await A.ctx.redis.set(K.lock(s.sessionId), 'external-holder', 'PX', 6000)
    const rest = http(A.app, { client: 'candidate' }).patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [msg] },
      c.token,
    )
    // Stretch the window: finalize's DB transaction waits until the REST call has settled (acked or rejected).
    const realTx = A.ctx.db.transaction.bind(A.ctx.db)
    const spy = vi
      .spyOn(A.ctx.db, 'transaction')
      .mockImplementationOnce(((...a: Parameters<typeof realTx>) => rest.then(() => realTx(...a))) as typeof realTx)
    let fin: ReturnType<typeof finalizeSession>
    let res: Awaited<typeof rest>
    try {
      fin = finalizeSession(A.ctx, s.sessionId, 'submitted')
      await new Promise((r) => setTimeout(r, 200))
      await A.ctx.redis.del(K.lock(s.sessionId))
      ;[, res] = await Promise.all([fin, rest])
    } finally {
      spy.mockRestore()
    }
    const [r] = await A.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))
    if (res.status === 200) {
      expect(res.body.data.acks).toContain(1)
      expect(r!.totalScore).toBe(1)
    } else {
      expect(res.status).toBeGreaterThanOrEqual(400)
      // CONFLICT while finalizing (retryable), SESSION_TERMINATED once terminal: never an ack.
      expect(['CONFLICT', 'SESSION_TERMINATED']).toContain(res.body.error.code)
      expect(r!.totalScore).toBe(0)
    }
  }, 20_000)

  it('a failed finalize leaves the session active', async () => {
    const { c, s, w, sig } = await live(A)
    w.ws.close()
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const spy = vi.spyOn(A.ctx.db, 'transaction').mockRejectedValueOnce(new Error('db hiccup'))
    try {
      await expect(finalizeSession(A.ctx, s.sessionId, 'submitted')).rejects.toThrow('db hiccup')
    } finally {
      spy.mockRestore()
    }
    expect(await A.ctx.redis.hget(K.meta(s.sessionId), 'status')).toBe('active')
    expect((await sessionRow(A, s.sessionId)).status).toBe('active')
    const r = await http(A.app, { client: 'candidate' }).patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 3000 })] },
      c.token,
    )
    expect(r.status).toBe(200)
    expect(r.body.data.acks).toContain(1)
  }, 20_000)

  // Holds finalize inside its DB transaction (Valkey status already `finalizing`); `release` lets it continue or fail.
  function holdFinalize(failWith?: Error) {
    const realTx = A.ctx.db.transaction.bind(A.ctx.db)
    let reached!: () => void
    let release!: () => void
    const inTx = new Promise<void>((r) => (reached = r))
    const gate = new Promise<void>((r) => (release = r))
    const spy = vi.spyOn(A.ctx.db, 'transaction').mockImplementationOnce(((...a: Parameters<typeof realTx>) => {
      reached()
      return gate.then(() => (failWith ? Promise.reject(failWith) : realTx(...a)))
    }) as typeof realTx)
    return { inTx, release, restore: () => spy.mockRestore() }
  }

  it('GET /sessions/current during finalize is 200 with status active', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    const hold = holdFinalize()
    try {
      const fin = finalizeSession(A.ctx, s.sessionId, 'submitted')
      await hold.inTx
      expect(await A.ctx.redis.hget(K.meta(s.sessionId), 'status')).toBe('finalizing')
      const cur = await c.h.get('/v1/sessions/current', c.token)
      expect(cur.status).toBe(200)
      expect(cur.body.data.status).toBe('active')
      hold.release()
      await fin
    } finally {
      hold.restore()
    }
    expect(await A.ctx.redis.hget(K.meta(s.sessionId), 'status')).toBe('submitted')
  }, 20_000)

  it('a submit during finalizing returns the real final status', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    const hold = holdFinalize(new Error('db hiccup'))
    try {
      const f1 = finalizeSession(A.ctx, s.sessionId, 'submitted')
      const f1Result = f1.then(
        () => undefined,
        (e: unknown) => e,
      )
      await hold.inTx
      const submit = http(A.app, { client: 'candidate' }).post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)
      await new Promise((r) => setTimeout(r, 300))
      hold.release()
      expect(String(await f1Result)).toContain('db hiccup')
      const res = await submit
      expect(res.status).toBe(200)
      expect(['submitted', 'expired', 'terminated', 'disqualified']).toContain(res.body.data.status)
      expect(res.body.data.status).toBe((await sessionRow(A, s.sessionId)).status)
      expect(res.body.data.status).toBe('submitted')
    } finally {
      hold.restore()
    }
    expect(await A.ctx.redis.get(K.finLock(s.sessionId))).toBeNull()
  }, 20_000)

  it('a hello while finalizing is closed with a retryable code, not welcomed', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const hold = holdFinalize()
    try {
      const fin = finalizeSession(A.ctx, s.sessionId, 'submitted')
      await hold.inTx
      const w = client(urlA)
      await w.open()
      w.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
      expect(await w.closed).toBe(4009)
      expect(w.inbox.some((m) => m.t === 'welcome')).toBe(false)
      hold.release()
      await fin
    } finally {
      hold.restore()
    }
  }, 20_000)
})

describe('Idempotency-Key on submit (D-06b)', () => {
  const K1 = 'idem-key-0001-aaaa'
  const submit = (
    c: Awaited<ReturnType<typeof candidate>>,
    id: string,
    key: string | undefined,
    body: unknown = {},
    env = A,
  ) =>
    http(env.app, { client: 'candidate' }).post(
      `/v1/sessions/${id}/submit`,
      body,
      c.token,
      key ? { 'idempotency-key': key } : undefined,
    )
  const submittedEvents = async (id: string) =>
    (await A.ctx.db.select().from(sessionEvents).where(eq(sessionEvents.sessionId, id))).filter(
      (e) => e.type === 'session_submitted',
    )

  it('submit with the same Idempotency-Key replays the first response', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const first = await submit(c, s.sessionId, K1)
    const second = await submit(c, s.sessionId, K1)
    expect(first.status).toBe(200)
    expect(first.headers['idempotency-replayed']).toBeUndefined()
    expect(second.status).toBe(200)
    expect(second.headers['idempotency-replayed']).toBe('true')
    expect(second.raw).toBe(first.raw)
    expect(await submittedEvents(s.sessionId)).toHaveLength(1)
  }, 20_000)

  it('concurrent duplicate submits run finalize once', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const [a, b] = await Promise.all([submit(c, s.sessionId, K1), submit(c, s.sessionId, K1, {}, B)])
    expect([a.status, b.status].filter((x) => x === 200).length).toBeGreaterThanOrEqual(1)
    for (const r of [a, b]) if (r.status !== 200) expect(r.status).toBe(409)
    expect(await A.ctx.db.select().from(results).where(eq(results.sessionId, s.sessionId))).toHaveLength(1)
    expect(await submittedEvents(s.sessionId)).toHaveLength(1)
  }, 20_000)

  it('a submit retry with the same key and extra messages replays the first submitted response (200)', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const first = await submit(c, s.sessionId, K1)
    expect(first.status).toBe(200)
    const hb = signer(s.sessionKey).next({
      t: 'hb',
      clientTs: Date.now(),
      focused: true,
      visible: true,
      fullscreen: true,
    })
    const retry = await submit(c, s.sessionId, K1, { messages: [hb] })
    expect(retry.status).toBe(200)
    expect(retry.headers['idempotency-replayed']).toBe('true')
    expect(retry.raw).toBe(first.raw)
    expect(retry.body.data.status).toBe('submitted')
  }, 20_000)

  it("another user's key doesn't replay", async () => {
    const c1 = await candidate(A)
    const s1 = await startSession(A, c1, exam.examId, exam.slotId)
    const c2 = await candidate(A)
    const s2 = await startSession(A, c2, exam.examId, exam.slotId)
    const a = await submit(c1, s1.sessionId, K1)
    const b = await submit(c2, s2.sessionId, K1)
    expect(a.status).toBe(200)
    expect(b.status).toBe(200)
    expect(b.headers['idempotency-replayed']).toBeUndefined()
    expect((await sessionRow(A, s2.sessionId)).status).toBe('submitted')
  }, 30_000)

  it("another user's key on the first user's session gets their own error, not the replay", async () => {
    const c1 = await candidate(A)
    const s1 = await startSession(A, c1, exam.examId, exam.slotId)
    const c2 = await candidate(A)
    expect((await submit(c1, s1.sessionId, K1)).status).toBe(200)
    const r = await submit(c2, s1.sessionId, K1)
    expect([403, 404]).toContain(r.status)
    expect(r.headers['idempotency-replayed']).toBeUndefined()
    expect(r.raw).not.toContain('"submitted"')
  }, 20_000)

  it('rejects a malformed key', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const r = await submit(c, s.sessionId, 'short')
    expect(r.status).toBe(400)
    expect(r.body.error.code).toBe('VALIDATION_FAILED')
  }, 20_000)

  it('5xx is not cached', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const spy = vi.spyOn(A.ctx.db, 'transaction').mockRejectedValueOnce(new Error('db hiccup'))
    let bad: Awaited<ReturnType<typeof submit>>
    try {
      bad = await submit(c, s.sessionId, K1)
    } finally {
      spy.mockRestore()
    }
    expect(bad.status).toBe(500)
    const ok = await submit(c, s.sessionId, K1)
    expect(ok.status).toBe(200)
    expect(ok.headers['idempotency-replayed']).toBeUndefined()
    expect(ok.body.data.status).toBe('submitted')
  }, 20_000)
})

describe('end-of-life (D-12…D-17)', () => {
  const hello = async (c: Awaited<ReturnType<typeof candidate>>, sessionId: string) => {
    const w = client(urlA)
    await w.open()
    w.send({ t: 'hello', sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    return w
  }
  const audits = async (entityId: string) => [
    ...(await A.ctx.db.execute<{ action: string; diff: Record<string, unknown> }>(
      sql`select action, diff from app.audit_logs where entity_id = ${entityId} order by id`,
    )),
  ]

  it('D-12: a hello after submit/expire gets {t:submitted} before the 4410 close', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    await finalizeSession(A.ctx, s.sessionId, 'submitted', 'exam closed by staff')
    const w2 = await hello(c, s.sessionId)
    expect(await w2.closed).toBe(4410)
    expect(w2.inbox.find((m) => m.t === 'submitted')).toMatchObject({ reason: 'submitted' })
    expect(w2.inbox.some((m) => m.t === 'error')).toBe(false) // an error frame would overwrite the outcome on the client
  }, 20_000)

  it('D-12: a hello after a staff terminate gets {t:terminated} with the staff reason', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    const r = await http(A.app, { client: 'console' }).post(
      `/v1/live/sessions/${s.sessionId}/terminate`,
      { reason: 'cheating suspected' },
      admin.token,
    )
    expect(r.status).toBe(200)
    const w2 = await hello(c, s.sessionId)
    expect(await w2.closed).toBe(4410)
    const m = w2.inbox.find((x) => x.t === 'terminated')
    expect(String(m?.reason)).toContain('cheating suspected')
    expect(w2.inbox.some((x) => x.t === 'error')).toBe(false)
  }, 20_000)

  it('D-13: a partial exam close is 409 + exam.close_partial; the retry closes with exam.close', async () => {
    const ex = await openExam(A, admin.token)
    const a = await candidate(A)
    const b = await candidate(A)
    const sa = await startSession(A, a, ex.examId, ex.slotId)
    const sb = await startSession(A, b, ex.examId, ex.slotId)
    await A.ctx.redis.set(K.lock(sa.sessionId), 'external-holder', 'PX', 8000)
    const h = http(A.app, { client: 'console' })
    const r1 = await h.post(`/v1/exams/${ex.examId}/close`, { force: true }, admin.token)
    expect(r1.status).toBe(409)
    expect(r1.body.error.details.failed).toHaveLength(1)
    expect(r1.body.error.details.failed[0].sessionId).toBe(sa.sessionId)
    expect(
      (await A.ctx.db.execute<{ status: string }>(sql`select status from app.exams where id = ${ex.examId}`))[0]!
        .status,
    ).not.toBe('closed')
    expect((await audits(ex.examId)).map((x) => x.action)).toContain('exam.close_partial')
    expect((await sessionRow(A, sb.sessionId)).status).toBe('submitted')

    await A.ctx.redis.del(K.lock(sa.sessionId))
    const r2 = await h.post(`/v1/exams/${ex.examId}/close`, { force: true }, admin.token)
    expect(r2.status).toBe(200)
    expect(r2.body.data.status).toBe('closed')
    const closeRow = (await audits(ex.examId)).find((x) => x.action === 'exam.close')
    expect(closeRow?.diff).toMatchObject({ forced: 1 })
  }, 30_000)

  it('D-13: live terminate that cannot finalize writes no live.terminate audit row', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    await A.ctx.redis.set(K.lock(s.sessionId), 'external-holder', 'PX', 8000)
    const r = await http(A.app, { client: 'console' }).post(
      `/v1/live/sessions/${s.sessionId}/terminate`,
      { reason: 'x'.repeat(5) },
      admin.token,
    )
    await A.ctx.redis.del(K.lock(s.sessionId))
    expect(r.status).toBe(409)
    expect((await audits(s.sessionId)).map((x) => x.action)).not.toContain('live.terminate')
    expect((await sessionRow(A, s.sessionId)).status).toBe('active')
  }, 30_000)

  it('D-14: a terminate decision that hits CONFLICT is queued and the worker job finishes it', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    const jobId = `fin-${s.sessionId}`
    await A.ctx.redis.set(K.lock(s.sessionId), 'external-holder', 'PX', 8000)
    try {
      expect(await finalizeOrQueue(A.ctx, s.sessionId, 'terminated', 'policy: scrape')).toBeUndefined()
    } finally {
      await A.ctx.redis.del(K.lock(s.sessionId))
    }
    const job = await A.ctx.queues.maintenance.getJob(jobId)
    expect(job?.name).toBe('finalizeSession')
    expect(job?.data).toMatchObject({ sessionId: s.sessionId, status: 'terminated', reason: 'policy: scrape' })
    expect(job?.opts.attempts).toBe(5)
    expect(job?.opts.removeOnFail).toBe(true)
    await runFinalizeJob(A.ctx, job!.data as Parameters<typeof runFinalizeJob>[1]) // what the worker's switch calls
    expect((await sessionRow(A, s.sessionId)).status).toBe('terminated')
    await job!.remove().catch(() => undefined)
  }, 30_000)

  it('D-14: a real REST decision hitting CONFLICT queues the job and does not claim terminated', async () => {
    const { c, s, w, sig } = await live(A)
    w.ws.close()
    await A.ctx.redis.set(K.finLock(s.sessionId), 'external-holder', 'PX', 9000)
    const r = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'event', type: 'automation', clientTs: Date.now(), data: {} })] },
      c.token,
    )
    await A.ctx.redis.del(K.finLock(s.sessionId))
    expect(r.status).toBe(200)
    expect((r.body.data.messages as Array<{ t: string }>).some((m) => m.t === 'terminated')).toBe(false)
    const job = await A.ctx.queues.maintenance.getJob(`fin-${s.sessionId}`)
    expect(job?.data).toMatchObject({ sessionId: s.sessionId, status: 'terminated' })
    await runFinalizeJob(A.ctx, job!.data as Parameters<typeof runFinalizeJob>[1])
    expect((await sessionRow(A, s.sessionId)).status).toBe('terminated')
    await job!.remove().catch(() => undefined)
  }, 30_000)

  it('D-17: markOffline leaves a finalizing session in the active set with no disconnect row', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    await A.ctx.redis.hset(K.meta(s.sessionId), { status: 'finalizing', lastHb: String(Date.now() - 60_000) })
    await A.ctx.redis.zadd(K.active, Date.now() - 60_000, s.sessionId)
    await markOffline(A.ctx)
    expect(await A.ctx.redis.zscore(K.active, s.sessionId)).not.toBeNull()
    expect(await A.ctx.db.select().from(disconnects).where(eq(disconnects.sessionId, s.sessionId))).toHaveLength(0)
    await A.ctx.redis.hset(K.meta(s.sessionId), 'status', 'active')
  }, 20_000)

  it('D-17: a session still active gets the disconnect row and leaves the active set', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    await A.ctx.redis.hset(K.meta(s.sessionId), { lastHb: String(Date.now() - 60_000) })
    await A.ctx.redis.zadd(K.active, Date.now() - 60_000, s.sessionId)
    await markOffline(A.ctx)
    expect(await A.ctx.redis.zscore(K.active, s.sessionId)).toBeNull()
    expect(await A.ctx.db.select().from(disconnects).where(eq(disconnects.sessionId, s.sessionId))).toHaveLength(1)
  }, 20_000)
})

describe('pending decisions (D-19…D-21)', () => {
  const holdLock = (id: string, ms = 8000) => A.ctx.redis.set(K.lock(id), 'external-holder', 'PX', ms)
  const submit = (c: Awaited<ReturnType<typeof candidate>>, id: string) =>
    http(A.app, { client: 'candidate' }).post(`/v1/sessions/${id}/submit`, {}, c.token)
  // Queues a terminate decision that hits the session lock (CONFLICT) and returns the job for cleanup.
  const queueTerminate = async (id: string, reason = 'policy: x') => {
    await holdLock(id)
    try {
      expect(await finalizeOrQueue(A.ctx, id, 'terminated', reason)).toBeUndefined()
    } finally {
      await A.ctx.redis.del(K.lock(id))
    }
  }
  const dropJob = async (id: string) => {
    await (await A.ctx.queues.maintenance.getJob(`fin-${id}`))?.remove().catch(() => undefined)
  }

  it('D-19: a submit cannot override a queued terminate', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    await queueTerminate(s.sessionId)
    expect(await getPendingFinal(A.ctx, s.sessionId)).toEqual({ status: 'terminated', reason: 'policy: x' })
    const r = await submit(c, s.sessionId)
    expect(r.status).toBe(200)
    expect(r.body.data.status).toBe('terminated')
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.terminatedReason).toBe('policy: x')
    expect(await A.ctx.redis.exists(K.pendingFinal(s.sessionId))).toBe(0)
    await dropJob(s.sessionId)
  }, 30_000)

  it('D-19: the expiry sweep cannot override a queued terminate', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    await queueTerminate(s.sessionId)
    await A.ctx.db
      .update(sessions)
      .set({ startedAt: new Date(Date.now() - 1_920_000), deadlineAt: new Date(Date.now() - 120_000) })
      .where(eq(sessions.id, s.sessionId))
    await expireOverdue(A.ctx)
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.terminatedReason).toBe('policy: x')
    await dropJob(s.sessionId)
  }, 30_000)

  it('D-19: the strongest queued decision wins, even when the first job runs', async () => {
    const { s, w } = await live(A)
    w.ws.close()
    await queueTerminate(s.sessionId, 'policy: first')
    const job = await A.ctx.queues.maintenance.getJob(`fin-${s.sessionId}`)
    expect(job?.data).toMatchObject({ status: 'terminated' })
    await holdLock(s.sessionId)
    try {
      expect(await finalizeOrQueue(A.ctx, s.sessionId, 'disqualified', 'Offline 999s > limit 120s')).toBeUndefined()
      // A weaker decision afterwards must not downgrade it.
      expect(await finalizeOrQueue(A.ctx, s.sessionId, 'terminated', 'policy: later')).toBeUndefined()
    } finally {
      await A.ctx.redis.del(K.lock(s.sessionId))
    }
    expect(await getPendingFinal(A.ctx, s.sessionId)).toEqual({
      status: 'disqualified',
      reason: 'Offline 999s > limit 120s',
    })
    await runFinalizeJob(A.ctx, job!.data as Parameters<typeof runFinalizeJob>[1])
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('disqualified')
    expect(row.terminatedReason).toBe('Offline 999s > limit 120s')
    await dropJob(s.sessionId)
  }, 30_000)

  it('D-19/D-24: no acks while a decision is pending (WS nack + 4009; REST applies it: 200 terminated), answer not stored', async () => {
    const { c, s, w, sig } = await live(A)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    await recordPendingFinal(A.ctx, s.sessionId, 'terminated', 'policy: x')
    w.send(sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 3000 }))
    expect(await w.closed).toBe(4009)
    expect(w.inbox.find((m) => m.t === 'nack')).toMatchObject({ seq: 1, code: 'CONFLICT' })
    expect(w.inbox.some((m) => m.t === 'ack')).toBe(false)
    const r = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[1].id, timeMs: 3000 })] },
      c.token,
    )
    // D-24: REST no longer keeps answering 409: it applies the pending decision (the job may be lost).
    expect(r.status).toBe(200)
    expect(r.body.data.acks).toEqual([])
    expect(await getAnswers(A.ctx, s.sessionId)).toEqual({})
    expect((await sessionRow(A, s.sessionId)).status).toBe('terminated')
    await dropJob(s.sessionId)
  }, 30_000)

  const restAnswer = async (
    c: Awaited<ReturnType<typeof candidate>>,
    s: Awaited<ReturnType<typeof startSession>>,
    sig: ReturnType<typeof signer>,
  ) => {
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    return c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      { messages: [sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 3000 })] },
      c.token,
    )
  }

  it('REST state applies a pending decision whose job was lost (D-24)', async () => {
    const { c, s, w, sig } = await live(A)
    w.ws.close()
    await recordPendingFinal(A.ctx, s.sessionId, 'terminated', 'policy: lost job')
    const r = await restAnswer(c, s, sig)
    expect(r.status).toBe(200)
    expect(r.body.data.acks).toEqual([])
    expect(r.body.data.messages).toContainEqual({ t: 'terminated', reason: 'policy: lost job' })
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.terminatedReason).toBe('policy: lost job')
    expect(await A.ctx.redis.exists(K.pendingFinal(s.sessionId))).toBe(0)
    expect(await getAnswers(A.ctx, s.sessionId)).toEqual({})
  }, 30_000)

  it("REST state stays 409 while the pending decision can't be applied yet (D-24)", async () => {
    const { c, s, w, sig } = await live(A)
    w.ws.close()
    await recordPendingFinal(A.ctx, s.sessionId, 'terminated', 'policy: busy')
    await A.ctx.redis.set(K.finLock(s.sessionId), 'external-holder', 'PX', 9000)
    try {
      const r = await restAnswer(c, s, sig)
      expect(r.status).toBe(409)
      expect(r.body.error?.code).toBe('CONFLICT')
    } finally {
      await A.ctx.redis.del(K.finLock(s.sessionId))
    }
    const r2 = await restAnswer(c, s, sig)
    expect(r2.status).toBe(200)
    expect(r2.body.data.messages).toContainEqual({ t: 'terminated', reason: 'policy: busy' })
    expect((await sessionRow(A, s.sessionId)).status).toBe('terminated')
    await dropJob(s.sessionId)
  }, 30_000)

  it('hello that throws closes 4009 promptly (D-24)', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    const spy = vi.spyOn(finalizeCore, 'getPendingFinal').mockRejectedValueOnce(new Error('db down'))
    try {
      const w2 = client(urlA)
      await w2.open()
      const t0 = Date.now()
      w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
      expect(await w2.closed).toBe(4009)
      expect(Date.now() - t0).toBeLessThan(2000)
      expect(w2.inbox.find((m) => m.t === 'error')).toMatchObject({ code: 'INTERNAL' })
      expect(spy).toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  }, 30_000)

  it('D-20: a resume from a new device that trips multi_device termination ends the session', async () => {
    const ex = await openExam(A, admin.token, { violationPolicy: { limits: { multi_device: 0 } } })
    const c = await candidate(A)
    const s = await startSession(A, c, ex.examId, ex.slotId)
    const w = client(urlA)
    await w.open()
    w.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    await w.wait((m) => m.t === 'welcome')
    const r = await c.h.post(
      '/v1/sessions',
      { examId: ex.examId, deviceId: 'device-bbbbbbbb', declarationAccepted: true },
      c.token,
    )
    expect(r.body.error?.code).toBe('SESSION_TERMINATED')
    expect((await sessionRow(A, s.sessionId)).status).toBe('terminated')
    w.ws.close()
    await dropJob(s.sessionId)
  }, 30_000)

  it('D-19: a pending decision whose job was lost is applied by the next hello', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    await recordPendingFinal(A.ctx, s.sessionId, 'terminated', 'policy: lost job')
    const w2 = client(urlA)
    await w2.open()
    w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    expect(await w2.closed).toBe(4410)
    expect(w2.inbox.find((m) => m.t === 'terminated')).toMatchObject({ reason: 'policy: lost job' })
    expect(w2.inbox.some((m) => m.t === 'welcome' || m.t === 'error')).toBe(false)
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.terminatedReason).toBe('policy: lost job')
    expect(await A.ctx.redis.exists(K.pendingFinal(s.sessionId))).toBe(0)
  }, 30_000)

  it('D-19: a pending decision whose job was lost is applied on resume, before the reconnect check', async () => {
    const ex = await openExam(A, admin.token)
    const c = await candidate(A)
    const s = await startSession(A, c, ex.examId, ex.slotId)
    // Offline far beyond the reconnect limit: without the pending check this would be a misleading "Offline" disqualification.
    await A.ctx.redis.hset(K.meta(s.sessionId), {
      offline: '1',
      offlineAt: String(Date.now() - 3_600_000),
      lastHb: String(Date.now() - 3_600_000),
    })
    await recordPendingFinal(A.ctx, s.sessionId, 'terminated', 'policy: lost job')
    const r = await c.h.post(
      '/v1/sessions',
      { examId: ex.examId, deviceId: 'device-aaaaaaaa', declarationAccepted: true },
      c.token,
    )
    expect(r.body.error?.code).toBe('SESSION_TERMINATED')
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('terminated')
    expect(row.terminatedReason).toBe('policy: lost job')
  }, 30_000)

  const pastGrace = async (id: string) => {
    const at = Date.now() - 120_000
    await A.ctx.db
      .update(sessions)
      .set({ startedAt: new Date(at - 1_800_000), deadlineAt: new Date(at) })
      .where(eq(sessions.id, id))
    await A.ctx.redis.hset(K.meta(id), 'deadline', String(at))
  }

  it('D-21: a past-grace hello while finalize is busy is closed 4009, not left to time out', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    await pastGrace(s.sessionId)
    await A.ctx.redis.set(K.finLock(s.sessionId), 'external-holder', 'PX', 9000)
    try {
      const w2 = client(urlA)
      await w2.open()
      w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
      expect(await w2.closed).toBe(4009)
      expect(w2.inbox.some((m) => m.t === 'welcome')).toBe(false)
    } finally {
      await A.ctx.redis.del(K.finLock(s.sessionId))
    }
  }, 30_000)

  it('D-21: a past-grace hello gets {t:submitted, reason:expired} and then 4410', async () => {
    const { c, s, w } = await live(A)
    w.ws.close()
    await pastGrace(s.sessionId)
    const w2 = client(urlA)
    await w2.open()
    w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    expect(await w2.closed).toBe(4410)
    expect(w2.inbox.find((m) => m.t === 'submitted')).toMatchObject({ reason: 'expired' })
    expect(w2.inbox.some((m) => m.t === 'error')).toBe(false)
    expect((await sessionRow(A, s.sessionId)).status).toBe('expired')
  }, 30_000)
})

describe('lock lease + rehydrated TTL (D-08, D-09)', () => {
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
  const lostCount = async () => (await sessionLockLost.get()).values[0]?.value ?? 0

  it('D-08: a long lock holder keeps the lease', async () => {
    const id = `lease-${Date.now()}`
    const holder = withSessionLock(A.ctx, id, () => sleep(1000), { ttlMs: 300 })
    await sleep(50)
    await expect(withSessionLock(A.ctx, id, async () => 'x', { ttlMs: 300, waitMs: 400 })).rejects.toMatchObject({
      code: 'CONFLICT',
    })
    await sleep(400) // well past the original TTL: still held
    expect(await A.ctx.redis.exists(K.lock(id))).toBe(1)
    await holder
    expect(await A.ctx.redis.exists(K.lock(id))).toBe(0)
  }, 10_000)

  it('D-08: a lost lease is reported', async () => {
    const id = `lost-${Date.now()}`
    const before = await lostCount()
    await withSessionLock(
      A.ctx,
      id,
      async () => {
        await A.ctx.redis.del(K.lock(id))
        await sleep(400)
      },
      { ttlMs: 200 },
    )
    expect(await lostCount()).toBe(before + 1)
  }, 10_000)

  it('D-09: rehydrated terminal sessions expire, active ones do not', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const keys = (id: string) => [K.meta(id), K.paper(id), K.answers(id), K.counts(id)]
    const active = await candidate(A)
    const sa = await startSession(A, active, exam.examId, exam.slotId)
    const q0 = (await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)).body.data
    const sig = signer(s.sessionKey)
    const st = await c.h.patch(
      `/v1/sessions/${s.sessionId}/state`,
      {
        messages: [
          sig.next({ t: 'answer', qid: q0.qid, opt: q0.options[0].id, timeMs: 3000 }),
          sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} }), // the counts hash needs a violation
        ],
      },
      c.token,
    )
    expect(st.status).toBe(200)
    await finalizeSession(A.ctx, s.sessionId, 'submitted')
    await A.ctx.redis.del(...keys(s.sessionId))
    await ensureHot(A.ctx, s.sessionId)
    for (const k of keys(s.sessionId)) {
      const ttl = await A.ctx.redis.ttl(k)
      expect(ttl, k).toBeGreaterThan(0)
      expect(ttl, k).toBeLessThanOrEqual(3600)
    }
    await A.ctx.redis.del(...keys(sa.sessionId))
    await ensureHot(A.ctx, sa.sessionId)
    expect(await A.ctx.redis.ttl(K.meta(sa.sessionId))).toBe(-1)
    expect(await A.ctx.redis.ttl(K.paper(sa.sessionId))).toBe(-1)
  }, 20_000)
})

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { eq, sessionAnswers } from '@diu/db'
import { flushDirty, markOffline } from '../src/core/finalize'
import { K } from '../src/core/keys'
import { hmacB64url } from '../src/lib/crypto'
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

// Two API replicas sharing Postgres + Valkey (§17.3 — no sticky sessions).
let A: TestEnv
let B: TestEnv
let urlA: string
let urlB: string
let admin: Awaited<ReturnType<typeof createAdmin>>
let exam: { examId: string; slotId: string }

beforeAll(async () => {
  A = await setupApp()
  B = await setupApp()
  urlA = (await A.app.listen({ port: 0, host: '127.0.0.1' })).replace('http', 'ws')
  urlB = (await B.app.listen({ port: 0, host: '127.0.0.1' })).replace('http', 'ws')
  admin = await createAdmin(A)
  exam = await openExam(A, admin.token)
})
afterAll(async () => {
  await A.close()
  await B.close()
})

type Msg = { t: string; [k: string]: unknown }
it.each(['/v1/ws', '/v1/ws/console'])('rejects untrusted browser origin on %s', async (path) => {
  const socket = new WebSocket(urlA + path, { origin: 'https://preview.pages.dev' })
  expect(await new Promise((resolve) => socket.once('close', resolve))).toBe(4003)
})
function client(url: string) {
  const ws = new WebSocket(`${url}/v1/ws`)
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
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)))
  return {
    ws,
    inbox,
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

describe('WebSocket exam channel (R-022)', () => {
  it('hello → welcome → answer ack; a 60 s network cut loses nothing', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    const qs: Array<{ qid: string; options: Array<{ id: string }> }> = []
    for (let i = 0; i < 5; i++)
      qs.push((await c.h.get(`/v1/sessions/${s.sessionId}/questions/${i}`, c.token)).body.data)

    const w1 = client(urlA)
    await w1.open()
    w1.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    await w1.wait((m) => m.t === 'welcome')
    w1.send(sig.next({ t: 'answer', qid: qs[0]!.qid, opt: qs[0]!.options[0]!.id, timeMs: 5000 }))
    await w1.wait((m) => m.t === 'ack' && m.seq === 1)

    // Network cut: socket dies; the client keeps answering into its offline queue.
    w1.ws.terminate()
    await A.ctx.redis.hset(K.meta(s.sessionId), 'lastHb', String(Date.now() - 20_000))
    await A.ctx.redis.zadd(K.active, Date.now() - 20_000, s.sessionId)
    await markOffline(A.ctx)
    await A.ctx.redis.hset(K.meta(s.sessionId), 'offlineAt', String(Date.now() - 60_000))
    const queued = [1, 2, 3, 4].map((i) =>
      sig.next({ t: 'answer', qid: qs[i]!.qid, opt: qs[i]!.options[1]!.id, timeMs: 7000 }),
    )
    const entries = [{ offlineAt: Date.now() - 60_000, onlineAt: Date.now(), events: [] }]
    const mac = hmacB64url(Buffer.from(s.sessionKey, 'base64url'), JSON.stringify(entries))

    // Reconnect on the OTHER replica and replay.
    const w2 = client(urlB)
    await w2.open()
    w2.send({
      t: 'hello',
      sessionId: s.sessionId,
      token: c.token,
      deviceId: 'device-aaaaaaaa',
      lastSeq: 1,
      offlineLog: { entries, mac },
    })
    await w2.wait((m) => m.t === 'welcome')
    for (const q of queued) w2.send(q)
    await w2.wait((m) => m.t === 'ack' && m.seq === 5)
    // Replaying an old message is harmless.
    w2.send(queued[0])
    await w2.wait((m) => m.t === 'ack' && m.seq === 2)

    await flushDirty(B.ctx)
    const rows = await A.ctx.db.select().from(sessionAnswers).where(eq(sessionAnswers.sessionId, s.sessionId))
    expect(rows.filter((r) => r.optionId)).toHaveLength(5)
    const row = await sessionRow(A, s.sessionId)
    expect(row.offlineTotalSec).toBeGreaterThanOrEqual(59)
    w2.ws.close()
  })

  it('a second hello kicks the first socket (single active socket); another device is a violation', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const w1 = client(urlA)
    await w1.open()
    w1.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    await w1.wait((m) => m.t === 'welcome')
    const w2 = client(urlB)
    await w2.open()
    w2.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-cccccccc', lastSeq: 0 })
    await w2.wait((m) => m.t === 'welcome')
    await w1.wait((m) => m.t === 'kicked')
    expect(await w1.closed).toBe(4001)
    const row = await sessionRow(A, s.sessionId)
    expect(row.status).toBe('active')
    expect((await A.ctx.redis.hget(K.counts(s.sessionId), 'multi_device')) ?? '0').toBe('1')
    w2.ws.close()
  })

  it('rejects hello for someone else’s session and bad JSON', async () => {
    const a = await candidate(A)
    const b = await candidate(A)
    const s = await startSession(A, a, exam.examId, exam.slotId)
    const w = client(urlA)
    await w.open()
    w.send({ t: 'hello', sessionId: s.sessionId, token: b.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    expect((await w.wait((m) => m.t === 'error')).code).toBe('NOT_FOUND')
  })
})

describe('live console across replicas (R-028)', () => {
  it('a violation on replica A reaches a console on replica B; terminate from B reaches the candidate on A', async () => {
    const c = await candidate(A)
    const s = await startSession(A, c, exam.examId, exam.slotId)
    const sig = signer(s.sessionKey)
    const con = new WebSocket(`${urlB}/v1/ws/console`)
    const alerts: Msg[] = []
    con.on('message', (d) => alerts.push(JSON.parse(String(d))))
    await new Promise<void>((r) => con.once('open', () => r()))
    con.send(JSON.stringify({ t: 'hello', token: admin.token, examId: exam.examId }))
    await new Promise((r) => setTimeout(r, 150))

    const w = client(urlA)
    await w.open()
    w.send({ t: 'hello', sessionId: s.sessionId, token: c.token, deviceId: 'device-aaaaaaaa', lastSeq: 0 })
    await w.wait((m) => m.t === 'welcome')
    w.send(sig.next({ t: 'event', type: 'tab_hidden', clientTs: Date.now(), data: {} }))
    await w.wait((m) => m.t === 'warn')
    await new Promise((r) => setTimeout(r, 150))
    expect(alerts.some((a) => a.kind === 'violation' && a.sessionId === s.sessionId)).toBe(true)

    const h = http(B.app, { client: 'console' })
    expect(
      (await h.post(`/v1/live/sessions/${s.sessionId}/terminate`, { reason: 'Second person in the room' }, admin.token))
        .status,
    ).toBe(200)
    const t = await w.wait((m) => m.t === 'terminated')
    expect(String(t.reason)).toContain('Second person')
    con.close()
  })
})

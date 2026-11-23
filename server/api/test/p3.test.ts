import Fastify, { type FastifyInstance } from 'fastify'
import { createHash } from 'node:crypto'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { auditAnchors, eq, exams, questions, results, sessionAnswers, sessions, sql } from '@diu/db'
import errorsPlugin from '../src/plugins/errors'
import { AppError } from '../src/lib/errors'
import { anchorAudit, verifyAuditWithAnchors } from '../src/core/anchors'
import { computeItemStats, detectCollusion } from '../src/core/analysis'
import { expireOverdue, flushDirty } from '../src/core/finalize'
import {
  candidate,
  createAdmin,
  departmentId,
  http,
  openExam,
  setupApp,
  signer,
  startSession,
  type TestEnv,
} from './helpers'

// A deterministic OpenAI-compatible server (chat + embeddings) so AI features are tested end to end.
let mock: FastifyInstance
let mockUrl = ''
const vec = (t: string) => {
  const h = createHash('sha256').update(t.toLowerCase().replace(/\s+/g, ' ').trim()).digest()
  return Array.from({ length: 16 }, (_, i) => (h[i]! - 128) / 128)
}
async function startMock() {
  mock = Fastify()
  mock.post('/v1/chat/completions', async (req) => {
    const body = req.body as { messages: Array<{ role: string; content: string }> }
    const sys = body.messages[0]!.content
    let content = '{}'
    if (sys.includes('multiple-choice questions'))
      content = JSON.stringify({
        questions: [
          {
            stem: 'Which planet is known as the Red Planet?',
            options: ['Venus', 'Mars', 'Jupiter', 'Saturn'],
            correctIndex: 1,
            explanation: 'Iron oxide.',
          },
        ],
      })
    else if (sys.includes('Review this admission-test MCQ'))
      content = '```json\n{"issues":["Distractor B is weak"],"verdict":"revise","suggestion":{"stem":"Improved?"}}\n```'
    else if (sys.includes('write 3–5 short'))
      content = JSON.stringify({ insights: ['LOGIC is the weakest section.', 'CSE leads on average.'] })
    else if (sys.includes('Translate the staff question'))
      content = JSON.stringify({
        sql: body.messages[1]!.content.includes('DROP')
          ? 'drop table app.users'
          : 'select program_code, count(*)::int as n from v_results group by 1 order by 2 desc limit 20',
        explanation: 'Results per program',
        chart: { type: 'bar', x: 'program_code', y: 'n' },
      })
    else if (sys.includes('integrity reviewer'))
      content = JSON.stringify({
        summary: 'Repeated tab switching ending in termination.',
        suggestedDecision: 'suspicious',
      })
    else content = 'OK'
    return {
      choices: [{ message: { role: 'assistant', content } }],
      usage: { prompt_tokens: 100, completion_tokens: 50 },
    }
  })
  mock.post('/v1/embeddings', async (req) => {
    const input = (req.body as { input: string[] }).input
    return { data: input.map((t, i) => ({ index: i, embedding: vec(t) })), usage: { prompt_tokens: 10 } }
  })
  mockUrl = (await mock.listen({ port: 0, host: '127.0.0.1' })) + '/v1'
}

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
beforeAll(async () => {
  await startMock()
  env = await setupApp()
  admin = await createAdmin(env)
})
afterAll(async () => {
  await env.close()
  await mock.close()
})

describe('AI provider settings (R-040)', () => {
  it('stores the key encrypted and never returns it; budget is enforced', async () => {
    const h = http(env.app, { client: 'console' })
    const put = await h.put(
      '/v1/settings/ai',
      {
        enabled: true,
        baseUrl: mockUrl,
        apiKey: 'sk-test-secret-1234',
        models: { generation: 'gen-m', insights: 'ins-m', ask: 'ask-m', integrity: 'int-m', embedding: 'emb-m' },
      },
      admin.token,
    )
    expect(put.status).toBe(200)
    const got = await h.get('/v1/settings/ai', admin.token)
    expect(got.body.data.apiKey).toBe('••••1234')
    expect(got.raw).not.toContain('sk-test-secret')
    const [row] = await env.ctx.db.execute<{ secret_enc: Buffer }>(
      sql`select secret_enc from app.settings where key = 'ai'`,
    )
    expect(row!.secret_enc.toString()).not.toContain('sk-test')
    const test = await h.post('/v1/settings/ai/test', {}, admin.token)
    expect(test.body.data.embedding.ok).toBe(true)
    expect(test.body.data.generation.ok).toBe(true)
  })
})

describe('AI question features (R-041)', () => {
  it('generates valid drafts tagged ai_generated, embeds them and flags duplicates', async () => {
    const h = http(env.app, { client: 'console' })
    const cse = await departmentId(env.ctx, 'CSE')
    const body = { sectionCode: 'IT', difficulty: 'easy', topic: 'planets', count: 1, departmentId: cse.id }
    const g1 = await h.post('/v1/ai/questions/generate', body, admin.token)
    expect(g1.status).toBe(200)
    expect(g1.body.data.created).toHaveLength(1)
    const [q] = await env.ctx.db.select().from(questions).where(eq(questions.id, g1.body.data.created[0]))
    expect(q!.status).toBe('draft')
    expect(q!.tags).toContain('ai_generated')
    expect(q!.embedding).toBeTruthy()
    const g2 = await h.post('/v1/ai/questions/generate', body, admin.token)
    expect(g2.body.data.duplicates[0]).toMatchObject({ similarTo: g1.body.data.created[0] })
    expect(g2.body.data.duplicates[0].similarity).toBeGreaterThan(0.99)
    const sim = await h.get(`/v1/questions/${g2.body.data.created[0]}/similar`, admin.token)
    expect(sim.body.data[0].duplicate).toBe(true)
    const imp = await h.post(`/v1/ai/questions/${g1.body.data.created[0]}/improve`, {}, admin.token)
    expect(imp.body.data.issues).toEqual(['Distractor B is weak'])
  })
})

describe('insights, ask the data, integrity explanation (R-043, R-044)', () => {
  it('insights from aggregates; ask runs a guarded read-only query; dangerous SQL is rejected', async () => {
    const h = http(env.app, { client: 'console' })
    const ex = await openExam(env, admin.token)
    const ins = await h.post('/v1/ai/insights', { exam: ex.examId }, admin.token)
    expect(ins.body.data.insights).toHaveLength(2)
    const ask = await h.post('/v1/ai/ask', { question: 'How many results per program?', exam: ex.examId }, admin.token)
    expect(ask.status).toBe(200)
    expect(ask.body.data.sql).toMatch(/^select/)
    expect(ask.body.data.columns).toEqual(['program_code', 'n'])
    const bad = await h.post('/v1/ai/ask', { question: 'DROP everything please', exam: ex.examId }, admin.token)
    expect(bad.status).toBe(400)
    expect(bad.body.error.message).toMatch(/rejected/)
    expect((await env.ctx.db.execute(sql`select count(*) from app.users`)).length).toBe(1)
  })
  it('integrity explanation is advisory and cached for the review page', async () => {
    const ex = await openExam(env, admin.token)
    const c = await candidate(env)
    const s = await startSession(env, c, ex.examId, ex.slotId)
    const h = http(env.app, { client: 'console' })
    const r = await h.post(`/v1/ai/integrity/${s.sessionId}/explain`, {}, admin.token)
    expect(r.body.data).toMatchObject({ suggestedDecision: 'suspicious', advisory: true })
    const d = await h.get(`/v1/integrity/sessions/${s.sessionId}`, admin.token)
    expect(d.body.data.aiExplanation.summary).toContain('tab switching')
  })
  it('budget cap blocks further calls', async () => {
    const h = http(env.app, { client: 'console' })
    const cur = (await h.get('/v1/settings/ai', admin.token)).body.data
    await h.put('/v1/settings/ai', { ...cur, apiKey: undefined, monthlyTokenBudget: 1 }, admin.token)
    const ex = await openExam(env, admin.token)
    const r = await h.post('/v1/ai/insights', { exam: ex.examId, refresh: true }, admin.token)
    expect(r.body.error.details.reason).toBe('AI_BUDGET')
    await h.put('/v1/settings/ai', { ...cur, apiKey: undefined, monthlyTokenBudget: 10_000_000 }, admin.token)
  })
})

describe('collusion + item statistics (R-048, R-042)', () => {
  it('flags a seeded colluding pair and computes item stats', async () => {
    const ex = await openExam(env, admin.token, {
      sections: [{ sectionCode: 'MATH', count: 9, difficultyMix: { easy: 3, medium: 3, hard: 3 } }],
    })
    const pair = [await candidate(env), await candidate(env)]
    const honest = await candidate(env)
    const ss = []
    for (const c of [...pair, honest]) ss.push(await startSession(env, c, ex.examId, ex.slotId))
    // Exposure balancing gives each candidate different questions; colluders in the same room see the same ones.
    const [first] = await env.ctx.db
      .select({ paper: sessions.paper })
      .from(sessions)
      .where(eq(sessions.id, ss[0]!.sessionId))
    await env.ctx.db.update(sessions).set({ paper: first!.paper }).where(eq(sessions.examId, ex.examId))
    for (const s of ss) await env.ctx.redis.del(`diu:sess:${s.sessionId}:paper`)
    const all = await env.ctx.db
      .select({ id: sessions.id, paper: sessions.paper })
      .from(sessions)
      .where(eq(sessions.examId, ex.examId))
    const qids = new Set(all.flatMap((x) => (x.paper as Array<{ qid: string }>).map((p) => p.qid)))
    const shared = [...qids].filter((q) =>
      all.every((x) => (x.paper as Array<{ qid: string }>).some((p) => p.qid === q)),
    )
    const wrongOf = async (qid: string, k: number) =>
      (
        await env.ctx.db.execute<{ id: string }>(
          sql`select id from app.question_options where question_id = ${qid} and not is_correct order by label`,
        )
      )[k]!.id
    for (const [i, s] of ss.entries()) {
      for (const qid of shared) {
        const opt = await wrongOf(qid, i < 2 ? 0 : 1 + (qid.charCodeAt(0) % 2))
        await env.ctx.db
          .insert(sessionAnswers)
          .values({ sessionId: s.sessionId, questionId: qid, optionId: opt, timeMs: 8000 })
          .onConflictDoNothing()
      }
    }
    await env.ctx.db.execute(
      sql`update app.sessions set started_at = now() - interval '40 minutes', deadline_at = now() - interval '1 minute' where exam_id = ${ex.examId}`,
    )
    await expireOverdue(env.ctx)
    const flagged = await detectCollusion(env.ctx, ex.examId, { minSharedWrong: Math.min(5, shared.length) })
    const ids = flagged.flatMap((f) => [f.a, f.b])
    expect(ids).toContain(ss[0]!.sessionId)
    expect(ids).toContain(ss[1]!.sessionId)
    expect(ids).not.toContain(ss[2]!.sessionId)
    const [r] = await env.ctx.db.select().from(results).where(eq(results.sessionId, ss[0]!.sessionId))
    expect(r!.integrityStatus).toBe('flagged')
    expect(await computeItemStats(env.ctx, ex.examId)).toBeGreaterThan(0)
    const [q] = await env.ctx.db.select().from(questions).where(eq(questions.id, shared[0]!))
    expect((q!.stats as { pCorrect: number }).pCorrect).toBe(0)
  })
})

describe('audit anchoring (R-051)', () => {
  it('anchors off-database and detects tampering with rows or anchors', async () => {
    const a = await anchorAudit(env.ctx)
    expect(a).toBeTruthy()
    expect((await verifyAuditWithAnchors(env.ctx)).ok).toBe(true)
    expect(env.ctx.storage.enabled).toBe(true)
    // Rewrite an anchor row (a DB admin covering tracks) → the stored copy no longer matches.
    await env.ctx.db
      .update(auditAnchors)
      .set({ hash: 'f'.repeat(64) })
      .where(eq(auditAnchors.id, a!.id))
    const v = await verifyAuditWithAnchors(env.ctx)
    expect(v.ok).toBe(false)
    expect(v.mismatches.map((m) => m.reason).join()).toMatch(/hash differs|altered/)
    await env.ctx.db.update(auditAnchors).set({ hash: a!.hash }).where(eq(auditAnchors.id, a!.id))
  })
})

describe('LAB mode, image render, storage (R-045, R-047, R-017, R-046)', () => {
  it('SEB config, Config Key header and IP allowlist are enforced', async () => {
    const key = 'seb-config-key-0123456789abcdef'
    const ex = await openExam(env, admin.token, {
      securityProfile: 'LAB',
      sebConfigKey: key,
      ipAllowlist: ['10.99.0.0/16'],
    })
    const cfg = await env.app.inject({
      method: 'GET',
      url: `/v1/exams/${ex.examId}/seb-config`,
      headers: { authorization: `Bearer ${admin.token}`, 'x-client': 'console' },
    })
    expect(cfg.headers['content-type']).toContain('application/seb')
    expect(cfg.body).toContain('<key>startURL</key>')
    const c = await candidate(env)
    await env.ctx.db.execute(
      sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${ex.slotId}`,
    )
    await c.h.post(`/v1/candidate/exams/${ex.examId}/register`, { slotId: ex.slotId }, c.token)
    await env.ctx.db.execute(
      sql`update app.exam_slots set start_at = now() - interval '1 minute' where id = ${ex.slotId}`,
    )
    const body = { examId: ex.examId, deviceId: 'device-labseat01', declarationAccepted: true }
    expect((await c.h.post('/v1/sessions', body, c.token)).body.error.code).toBe('SEB_REQUIRED')
    const hash = createHash('sha256').update(`http://localhost:3000/v1/sessions${key}`).digest('hex')
    const wrongNet = await env.app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: body,
      headers: {
        authorization: `Bearer ${c.token}`,
        'x-client': 'candidate',
        'x-forwarded-for': '172.16.5.5',
        'x-safeexambrowser-configkeyhash': hash,
      },
    })
    expect(wrongNet.json().error.details.reason).toBe('IP_NOT_ALLOWED')
    const ok = await env.app.inject({
      method: 'POST',
      url: '/v1/sessions',
      payload: body,
      headers: {
        authorization: `Bearer ${c.token}`,
        'x-client': 'candidate',
        'x-forwarded-for': '10.99.3.4',
        'x-safeexambrowser-configkeyhash': hash,
      },
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json().data.securityProfile).toBe('LAB')
  })

  it('render_mode=image hides text from JSON and serves a PNG', async () => {
    const ex = await openExam(env, admin.token, { renderMode: 'image' })
    const c = await candidate(env)
    const s = await startSession(env, c, ex.examId, ex.slotId)
    const q = await c.h.get(`/v1/sessions/${s.sessionId}/questions/0`, c.token)
    expect(q.body.data.imageMode).toBe(true)
    expect(q.body.data.stem).toBe('')
    expect(q.body.data.options.every((o: { text: string }) => o.text === '')).toBe(true)
    const img = await env.app.inject({
      method: 'GET',
      url: `/v1/sessions/${s.sessionId}/questions/0/image`,
      headers: { authorization: `Bearer ${c.token}`, 'x-client': 'candidate' },
    })
    expect(img.headers['content-type']).toBe('image/png')
    expect(img.rawPayload.subarray(1, 4).toString()).toBe('PNG')
  })

  it('image renders do not block the event loop', async () => {
    const ex = await openExam(env, admin.token, { renderMode: 'image' })
    // Three candidates: options are permuted per session, so (question x theme x session) are all distinct layouts,
    // i.e. 30 real Satori renders rather than cache hits.
    // Sequential: startSession moves the shared slot to the future, registers, then opens it "now". Run in parallel, one
    // candidate's open could land between another's reset and register (EXAM_NOT_OPEN, "slot has already started").
    const sessions: Array<{ c: Awaited<ReturnType<typeof candidate>>; s: Awaited<ReturnType<typeof startSession>> }> =
      []
    for (let k = 0; k < 3; k++) {
      const c = await candidate(env)
      sessions.push({ c, s: await startSession(env, c, ex.examId, ex.slotId) })
    }
    const get = ({ c, s }: (typeof sessions)[number], i: number, dark: boolean) =>
      env.app.inject({
        method: 'GET',
        url: `/v1/sessions/${s.sessionId}/questions/${i}/image?dark=${dark}`,
        headers: { authorization: `Bearer ${c.token}`, 'x-client': 'candidate' },
      })
    await get(sessions[0]!, 0, false) // start the pool (worker spawn + font load are one-off costs)
    const loop = monitorEventLoopDelay({ resolution: 10 })
    loop.enable()
    const imgs = await Promise.all(
      sessions.flatMap((x) => [0, 1, 2, 3, 4].flatMap((i) => [get(x, i, false), get(x, i, true)])),
    )
    loop.disable()
    expect(imgs).toHaveLength(30)
    for (const r of imgs) {
      expect(r.statusCode).toBe(200)
      expect(r.headers['content-type']).toBe('image/png')
    }
    // Rendered on the loop (RENDER_WORKERS=0) these 30 renders keep it busy for seconds: measured mean delay 54 ms and
    // max ~100-200 ms, vs mean ~10.9 ms (the 10 ms sampling resolution) and max ~17 ms with the worker pool. Histogram
    // values are nanoseconds. A single render is only ~100 ms, so the max alone can't see back-to-back blocking; the mean can.
    expect(loop.max / 1e6).toBeLessThan(250)
    expect(loop.mean / 1e6).toBeLessThan(30) // headroom for a loaded CI runner; inline rendering measured 54 ms
  })

  it('maps @fastify/under-pressure rejections to a retryable 503', async () => {
    const app = Fastify()
    await app.register(errorsPlugin)
    app.get('/busy', async () => {
      throw Object.assign(new Error('Service Unavailable'), { statusCode: 503, code: 'FST_UNDER_PRESSURE' })
    })
    const res = await app.inject({ method: 'GET', url: '/busy' })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe('RATE_LIMITED')
    expect(res.headers['retry-after']).toBe('1')
    await app.close()
  })

  it('maps a full render queue (AppError RATE_LIMITED, status 503) to 503 with Retry-After', async () => {
    const app = Fastify()
    await app.register(errorsPlugin)
    app.get('/full', async () => {
      throw new AppError('RATE_LIMITED', 'Server is busy, retry shortly', undefined, 503)
    })
    const res = await app.inject({ method: 'GET', url: '/full' })
    expect(res.statusCode).toBe(503)
    expect(res.json().error.code).toBe('RATE_LIMITED')
    expect(res.headers['retry-after']).toBe('1')
    await app.close()
  })

  it('question image + webcam snapshot uploads go through presigned URLs', async () => {
    const h = http(env.app, { client: 'console' })
    const pre = await h.post('/v1/questions/uploads/presign', { contentType: 'image/png', size: 1000 }, admin.token)
    expect(pre.status).toBe(200)
    const png = Buffer.from(
      '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6300010000050001a5f645400000000049454e44ae426082',
      'hex',
    )
    const up = await fetch(pre.body.data.url, { method: 'PUT', body: png, headers: { 'content-type': 'image/png' } })
    expect(up.ok).toBe(true)
    const cse = await departmentId(env.ctx, 'CSE')
    const q = await h.post(
      '/v1/questions',
      {
        sectionCode: 'MATH',
        departmentId: cse.id,
        stem: 'Read the chart: which bar is tallest?',
        options: [{ text: 'A1' }, { text: 'B1' }, { text: 'C1' }, { text: 'D1' }],
        correctIndex: 0,
        difficulty: 'easy',
        imageKey: pre.body.data.key,
      },
      admin.token,
    )
    expect(q.status, JSON.stringify(q.body)).toBe(201)
    expect(q.body.data.imageUrl).toMatch(/^http/)
    expect((await fetch(q.body.data.imageUrl)).ok).toBe(true)

    const ex = await openExam(env, admin.token, { webcamRequired: true })
    const c = await candidate(env)
    await env.ctx.db.execute(
      sql`update app.exam_slots set start_at = now() + interval '2 minutes' where id = ${ex.slotId}`,
    )
    await c.h.post(`/v1/candidate/exams/${ex.examId}/register`, { slotId: ex.slotId }, c.token)
    await env.ctx.db.execute(
      sql`update app.exam_slots set start_at = now() - interval '1 minute' where id = ${ex.slotId}`,
    )
    expect(
      (
        await c.h.post(
          '/v1/sessions',
          { examId: ex.examId, deviceId: 'device-cam00001', declarationAccepted: true },
          c.token,
        )
      ).body.error.details.reason,
    ).toBe('WEBCAM_REQUIRED')
    const st = await c.h.post(
      '/v1/sessions',
      { examId: ex.examId, deviceId: 'device-cam00001', declarationAccepted: true, webcamGranted: true },
      c.token,
    )
    expect(st.body.data.webcamRequired).toBe(true)
    const snap = await c.h.post(
      `/v1/sessions/${st.body.data.sessionId}/snapshots/presign`,
      { flags: ['multi_face'] },
      c.token,
    )
    expect(
      (await fetch(snap.body.data.url, { method: 'PUT', body: png, headers: { 'content-type': 'image/jpeg' } })).ok,
    ).toBe(true)
    const sig = signer(st.body.data.sessionKey)
    await c.h.patch(
      `/v1/sessions/${st.body.data.sessionId}/state`,
      { messages: [sig.next({ t: 'event', type: 'proctor_multi_face', clientTs: Date.now(), data: {} })] },
      c.token,
    )
    await flushDirty(env.ctx)
    const d = await h.get(`/v1/integrity/sessions/${st.body.data.sessionId}`, admin.token)
    expect(d.body.data.snapshots[0].flags).toEqual(['multi_face'])
    expect(d.body.data.snapshots[0].url).toMatch(/^http/)
    expect(d.body.data.counts.proctor_multi_face).toBe(1)
    void exams
  })
})

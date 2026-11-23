import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { v7 as uuidv7 } from 'uuid'
import {
  candidateProfiles,
  eq,
  examSlots,
  exams,
  notifications,
  registrations,
  results,
  sessionAnswers,
  sessions,
  sql,
  users,
} from '@diu/db'
import { answerKey, type PaperEntry } from '../src/core/sessions'
import { executeRelease } from '../src/core/release'
import { recomputeExam } from '../src/core/recompute'
import { getExam } from '../src/modules/exams/service'
import { verifyAuditChain } from '../src/core/audit'
import {
  candidate,
  createAdmin,
  http,
  openExam,
  programId,
  setupApp,
  SMALL_SECTIONS,
  startSession,
  type TestEnv,
} from './helpers'

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
beforeAll(async () => {
  env = await setupApp()
  admin = await createAdmin(env)
})
afterAll(async () => env.close())

describe('exam management (R-018)', () => {
  it('preflight blocks publishing when the bank is too small and reports coverage', async () => {
    const h = http(env.app, { client: 'console' })
    const now = Date.now()
    const e = await h.post(
      '/v1/exams',
      {
        title: 'Too big',
        regStartAt: new Date(now).toISOString(),
        regEndAt: new Date(now + 3600_000).toISOString(),
        durationMin: 54,
        sections: [{ sectionCode: 'IT', count: 20, difficultyMix: { easy: 10, medium: 5, hard: 5 } }],
      },
      admin.token,
    )
    const pf = await h.post(`/v1/exams/${e.body.data.id}/preflight`, {}, admin.token)
    expect(pf.body.data.ok).toBe(false)
    const ids = pf.body.data.checks
      .filter((c: { ok: boolean; level: string }) => !c.ok && c.level === 'error')
      .map((c: { id: string }) => c.id)
    expect(ids).toEqual(expect.arrayContaining(['bank', 'slots']))
    const pub = await h.post(`/v1/exams/${e.body.data.id}/publish`, {}, admin.token)
    expect(pub.status).toBe(409)
  })

  it('release time must be after the last slot ends', async () => {
    const h = http(env.app, { client: 'console' })
    const { examId } = await openExam(env, admin.token)
    const bad = await h.put(
      `/v1/exams/${examId}/release`,
      { releaseAt: new Date(Date.now() + 60_000).toISOString() },
      admin.token,
    )
    expect(bad.status).toBe(400)
  })

  it('structural fields lock once a candidate starts', async () => {
    const h = http(env.app, { client: 'console' })
    const ex = await openExam(env, admin.token)
    expect((await h.patch(`/v1/exams/${ex.examId}`, { durationMin: 40 }, admin.token)).status).toBe(200)
    const c = await candidate(env)
    await startSession(env, c, ex.examId, ex.slotId)
    const locked = await h.patch(`/v1/exams/${ex.examId}`, { durationMin: 45, sections: SMALL_SECTIONS }, admin.token)
    expect(locked.body.error.code).toBe('EXAM_LOCKED')
    expect((await h.patch(`/v1/exams/${ex.examId}`, { title: 'Renamed is fine' }, admin.token)).status).toBe(200)
  })

  it('only university-scope staff manage exams', async () => {
    const c = await candidate(env)
    expect((await c.h.post('/v1/exams', {}, c.token)).status).toBe(403)
  })
})

describe('candidate registration (R-020)', () => {
  it('requires a verified email, respects capacity, allows slot change before starting', async () => {
    const ex = await openExam(env, admin.token)
    const unverified = await candidate(env, { verify: false })
    const r = await unverified.h.post(
      `/v1/candidate/exams/${ex.examId}/register`,
      { slotId: ex.slotId },
      unverified.token,
    )
    expect(r.body.error.code).toBe('EMAIL_NOT_VERIFIED')

    const h = http(env.app, { client: 'console' })
    const tiny = await h.post(
      `/v1/exams/${ex.examId}/slots`,
      {
        startAt: new Date(Date.now() + 3600_000).toISOString(),
        endAt: new Date(Date.now() + 5400_000).toISOString(),
        capacity: 1,
      },
      admin.token,
    )
    const a = await candidate(env)
    const b = await candidate(env)
    expect(
      (await a.h.post(`/v1/candidate/exams/${ex.examId}/register`, { slotId: tiny.body.data.id }, a.token)).status,
    ).toBe(201)
    expect(
      (await b.h.post(`/v1/candidate/exams/${ex.examId}/register`, { slotId: tiny.body.data.id }, b.token)).status,
    ).toBe(409)
    expect((await a.h.post(`/v1/candidate/exams/${ex.examId}/register`, { slotId: ex.slotId }, a.token)).status).toBe(
      201,
    )
    const [reg] = await env.ctx.db.select().from(registrations).where(eq(registrations.candidateId, a.id))
    expect(reg!.slotId).toBe(ex.slotId)
    const list = await a.h.get('/v1/candidate/exams', a.token)
    expect(list.body.data.find((e: { id: string }) => e.id === ex.examId).registration.slotId).toBe(ex.slotId)
  })
})

describe('release at scale (R-031)', () => {
  it('releases 1,000 seeded candidates in one transaction with an accurate report', async () => {
    const ex = await openExam(env, admin.token)
    const prog = await programId(env.ctx, 'BBA')
    const N = 1000
    const rows = Array.from({ length: N }, (_, i) => ({
      id: uuidv7(),
      email: `bulk.${ex.examId.slice(-6)}.${i}@example.test`,
    }))
    await env.ctx.db.transaction(async (tx) => {
      await tx.insert(users).values(
        rows.map((r) => ({
          id: r.id,
          email: r.email,
          name: `Bulk ${r.email}`,
          passwordHash: '!',
          role: 'candidate' as const,
          emailVerifiedAt: new Date(),
        })),
      )
      await tx.insert(candidateProfiles).values(
        rows.map((r) => ({
          userId: r.id,
          fullName: 'Bulk',
          phone: '+8801712345678',
          programId: prog,
          sscGpa: 5,
          hscGpa: 5,
          hscGroup: 'science',
        })),
      )
      const regs = await tx
        .insert(registrations)
        .values(rows.map((r) => ({ examId: ex.examId, slotId: ex.slotId, candidateId: r.id })))
        .returning()
      const sess = await tx
        .insert(sessions)
        .values(
          regs.map((g) => ({
            registrationId: g.id,
            examId: ex.examId,
            candidateId: g.candidateId,
            status: 'submitted' as const,
            startedAt: new Date(Date.now() - 3600_000),
            deadlineAt: new Date(Date.now() - 600_000),
            submittedAt: new Date(Date.now() - 900_000),
            paper: [],
            sessionKeyEnc: 'x',
            deviceId: 'd',
            declarationAt: new Date(),
          })),
        )
        .returning()
      await tx.insert(results).values(
        sess.map((s, i) => ({
          sessionId: s.id,
          examId: ex.examId,
          candidateId: s.candidateId,
          programId: prog,
          sectionScores: {},
          totalScore: i % 50,
          totalQuestions: 50,
          percentage: (i % 50) * 2,
          eligibility: i % 3 === 0 ? 'ELIGIBLE' : 'NOT_ELIGIBLE',
          timeTakenSec: 1000 + i,
          submittedAt: s.submittedAt!,
          thresholdsUsed: {},
          disqualified: i % 100 === 0,
        })),
      )
    })
    await env.ctx.db
      .update(examSlots)
      .set({ startAt: new Date(Date.now() - 7200_000), endAt: new Date(Date.now() - 3600_000) })
      .where(eq(examSlots.id, ex.slotId))
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, ex.examId))
    const t0 = performance.now()
    const r = await executeRelease(env.ctx, ex.examId, admin.id)
    const ms = performance.now() - t0
    expect(r.released).toBe(N)
    const [{ released } = { released: 0 }] = await env.ctx.db.execute<{ released: number }>(
      sql`select count(*)::int as released from app.results where exam_id = ${ex.examId} and status = 'released'`,
    )
    expect(released).toBe(N)
    const notes = await env.ctx.db
      .select({ template: notifications.template })
      .from(notifications)
      .where(eq(notifications.examId, ex.examId))
    expect(notes).toHaveLength(N)
    expect(notes.filter((n) => n.template === 'disqualified')).toHaveLength(10)
    const report = await http(env.app, { client: 'console' }).get(`/v1/exams/${ex.examId}/release/report`, admin.token)
    expect(report.body.data.pending).toBe(N)
    const merit = await http(env.app, { client: 'console' }).get(
      `/v1/results/merit?exam=${ex.examId}&program=${prog}`,
      admin.token,
    )
    expect(merit.body.data).toHaveLength(N - 10)
    expect(merit.body.data[0].rank).toBe(1)
    expect(ms).toBeLessThan(30_000)
  })
})

describe('Idempotency-Key on release (D-06b)', () => {
  it('release/execute with the same key twice returns an identical body and releases once', async () => {
    const ex = await openExam(env, admin.token)
    await env.ctx.db
      .update(examSlots)
      .set({ startAt: new Date(Date.now() - 7200_000), endAt: new Date(Date.now() - 3600_000) })
      .where(eq(examSlots.id, ex.slotId))
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, ex.examId))
    const h = http(env.app, { client: 'console' })
    const hdr = { 'idempotency-key': 'release-key-0001' }
    const first = await h.post(`/v1/exams/${ex.examId}/release/execute`, {}, admin.token, hdr)
    const second = await h.post(`/v1/exams/${ex.examId}/release/execute`, {}, admin.token, hdr)
    expect(first.status).toBe(200)
    expect(first.headers['idempotency-replayed']).toBeUndefined()
    expect(second.headers['idempotency-replayed']).toBe('true')
    expect(second.raw).toBe(first.raw)
    expect(second.body.data.already).toBe(false)
    const rows = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.audit_logs where action = 'release.execute' and entity_id = ${ex.examId}`,
    )
    expect(rows[0]!.n).toBe(1)
    // A different key is a new request: state-idempotent, reports `already`.
    const third = await h.post(`/v1/exams/${ex.examId}/release/execute`, {}, admin.token, {
      'idempotency-key': 'release-key-0002',
    })
    expect(third.body.data.already).toBe(true)
  })

  it('PUT release replays with the same key', async () => {
    const ex = await openExam(env, admin.token)
    const h = http(env.app, { client: 'console' })
    const at = new Date(Date.now() + 5 * 3600_000).toISOString()
    const hdr = { 'idempotency-key': 'release-key-0003' }
    const a = await h.put(`/v1/exams/${ex.examId}/release`, { releaseAt: at, includeSummary: false }, admin.token, hdr)
    const b = await h.put(`/v1/exams/${ex.examId}/release`, { releaseAt: at, includeSummary: false }, admin.token, hdr)
    expect(a.status).toBe(200)
    expect(b.headers['idempotency-replayed']).toBe('true')
    expect(b.raw).toBe(a.raw)
  })

  it('PUT release: same key with a different body -> 409', async () => {
    const ex = await openExam(env, admin.token)
    const h = http(env.app, { client: 'console' })
    const hdr = { 'idempotency-key': 'release-key-0004' }
    const at = (h_: number) => new Date(Date.now() + h_ * 3600_000).toISOString()
    expect(
      (await h.put(`/v1/exams/${ex.examId}/release`, { releaseAt: at(5), includeSummary: false }, admin.token, hdr))
        .status,
    ).toBe(200)
    const r = await h.put(
      `/v1/exams/${ex.examId}/release`,
      { releaseAt: at(6), includeSummary: false },
      admin.token,
      hdr,
    )
    expect(r.status).toBe(409)
    expect(r.body.error.code).toBe('CONFLICT')
  })
})

describe('audit chain (§13.6)', () => {
  it('verifies, and detects tampering even by a database superuser', async () => {
    expect((await verifyAuditChain(env.ctx.db)).ok).toBe(true)
    await env.ctx.db
      .transaction(async (tx) => {
        await tx.execute(sql`alter table app.audit_logs disable trigger audit_logs_append_only`)
        await tx.execute(
          sql`update app.audit_logs set action = 'tampered' where id = (select min(id) from app.audit_logs)`,
        )
        const r = await verifyAuditChain(tx)
        expect(r.ok).toBe(false)
        tx.rollback()
      })
      .catch((e) => {
        if (!String(e).includes('Rollback')) throw e
      })
    expect((await verifyAuditChain(env.ctx.db)).ok).toBe(true)
  })
})

/** Opens an exam, submits `n` candidates' sessions and moves the exam to "ready to release". */
async function submittedExam(n: number) {
  const ex = await openExam(env, admin.token)
  for (const c of await Promise.all(Array.from({ length: n }, () => candidate(env)))) {
    const s = await startSession(env, c, ex.examId, ex.slotId)
    expect((await c.h.post(`/v1/sessions/${s.sessionId}/submit`, {}, c.token)).status).toBe(200)
  }
  await env.ctx.db
    .update(examSlots)
    .set({ startAt: new Date(Date.now() - 7200_000), endAt: new Date(Date.now() - 3600_000) })
    .where(eq(examSlots.id, ex.slotId))
  return ex
}

/** Holds a row lock inside an open transaction until `release()`; resolves once the lock is taken. */
async function holdLock(query: ReturnType<typeof sql>) {
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  let taken!: () => void
  const locked = new Promise<void>((r) => (taken = r))
  const done = env.ctx.db.transaction(async (tx) => {
    await tx.execute(query)
    taken()
    await gate
  })
  await locked
  return { release, done }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('single-run staff writes (D-27)', () => {
  it('concurrent release executes write one release', async () => {
    const ex = await submittedExam(3)
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, ex.examId))
    // Both callers pass the pre-check, then queue on the exam row lock held here.
    const held = await holdLock(sql`select id from app.exams where id = ${ex.examId} for update`)
    const calls = [executeRelease(env.ctx, ex.examId, admin.id), executeRelease(env.ctx, ex.examId)]
    await sleep(300)
    held.release()
    await held.done
    const out = await Promise.all(calls)
    expect(out.filter((o) => o.already)).toHaveLength(1)
    expect(out.find((o) => !o.already)!.released).toBe(3)
    const [rel] = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.result_releases where exam_id = ${ex.examId} and status = 'executed'`,
    )
    expect(rel!.n).toBe(1)
    const [aud] = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.audit_logs where action = 'release.execute' and entity_id = ${ex.examId}`,
    )
    expect(aud!.n).toBe(1)
    const rows = await env.ctx.db.select({ status: results.status }).from(results).where(eq(results.examId, ex.examId))
    expect(rows.map((r) => r.status)).toEqual(['released', 'released', 'released'])
    const notes = await env.ctx.db.select().from(notifications).where(eq(notifications.examId, ex.examId))
    expect(notes).toHaveLength(3)
  })

  it('concurrent release/execute requests with different keys release once', async () => {
    const ex = await submittedExam(2)
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, ex.examId))
    const h = http(env.app, { client: 'console' })
    const [a, b] = await Promise.all(
      ['release-conc-0001', 'release-conc-0002'].map((k) =>
        h.post(`/v1/exams/${ex.examId}/release/execute`, {}, admin.token, { 'idempotency-key': k }),
      ),
    )
    expect([a!.status, b!.status]).toEqual([200, 200])
    expect([a!.body.data.already, b!.body.data.already].sort()).toEqual([false, true])
    const [aud] = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.audit_logs where action = 'release.execute' and entity_id = ${ex.examId}`,
    )
    expect(aud!.n).toBe(1)
  })

  it('concurrent recompute: one runs, one 409', async () => {
    const ex = await submittedExam(3)
    const h = http(env.app, { client: 'console' })
    // Stale stored scores, as after an answer-key fix: the recompute changes every result.
    await env.ctx.db
      .update(results)
      .set({ percentage: 77, totalScore: 4, eligibility: 'ELIGIBLE' })
      .where(eq(results.examId, ex.examId))
    // Pin the first run inside its transaction (it blocks on this row lock when it updates) so the second overlaps.
    const held = await holdLock(sql`select id from app.results where exam_id = ${ex.examId} limit 1 for update`)
    const first = h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'key fixed' }, admin.token)
    for (let i = 0; i < 100; i++) {
      const [l] = await env.ctx.db.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and classid = 7461003 and granted`,
      )
      if (l!.n > 0) break
      await sleep(50)
    }
    const second = await h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'key fixed again' }, admin.token)
    expect(second.status).toBe(409)
    expect(second.body.error.code).toBe('CONFLICT')
    held.release()
    await held.done
    const ok = await first
    expect(ok.status).toBe(200)
    expect(ok.body.data).toEqual({ total: 3, changed: 3 })
    const rows = await env.ctx.db.select().from(results).where(eq(results.examId, ex.examId))
    for (const r of rows) {
      expect(r.history).toHaveLength(1)
      expect(Number(r.percentage)).toBe(0)
    }
    const [aud] = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.audit_logs where action = 'results.recompute' and entity_id = ${ex.examId}`,
    )
    expect(aud!.n).toBe(1)
    // The lock is released with the transaction: a later run is allowed (and finds nothing to change).
    const again = await h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'check again' }, admin.token)
    expect(again.body.data).toEqual({ total: 3, changed: 0 })
  })

  it('release waits for an in-flight recompute and publishes the recomputed scores', async () => {
    const ex = await submittedExam(3)
    const h = http(env.app, { client: 'console' })
    await env.ctx.db
      .update(results)
      .set({ percentage: 77, totalScore: 4, eligibility: 'ELIGIBLE' })
      .where(eq(results.examId, ex.examId))
    await env.ctx.db
      .update(exams)
      .set({ releaseAt: new Date(Date.now() - 1000) })
      .where(eq(exams.id, ex.examId))
    const advisory = async (granted: boolean) => {
      for (let i = 0; i < 100; i++) {
        const [l] = await env.ctx.db.execute<{ n: number }>(
          sql`select count(*)::int as n from pg_locks where locktype = 'advisory' and classid = 7461003 and granted = ${granted}`,
        )
        if (l!.n > 0) return true
        await sleep(50)
      }
      return false
    }
    // Pin the recompute mid-run: it holds 7461003 and blocks updating a row this side transaction holds.
    const held = await holdLock(sql`select id from app.results where exam_id = ${ex.examId} limit 1 for update`)
    const recompute = h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'key fixed' }, admin.token)
    expect(await advisory(true)).toBe(true)
    // The release queues behind the recompute (exam row lock taken, advisory lock not granted).
    const release = executeRelease(env.ctx, ex.examId, admin.id)
    expect(await advisory(false)).toBe(true)
    held.release()
    await held.done
    const [rec, rel] = await Promise.all([recompute, release])
    expect(rec.status).toBe(200)
    expect(rec.body.data).toEqual({ total: 3, changed: 3 })
    expect(rel).toMatchObject({ released: 3, already: false })
    const rows = await env.ctx.db.select().from(results).where(eq(results.examId, ex.examId))
    for (const r of rows) {
      expect(r.status).toBe('released')
      expect(Number(r.percentage)).toBe(0)
      expect(r.history).toHaveLength(1)
    }
  })

  it('recompute is atomic', async () => {
    const ex = await submittedExam(3)
    const h = http(env.app, { client: 'console' })
    await env.ctx.db
      .update(results)
      .set({ percentage: 77, totalScore: 4, eligibility: 'ELIGIBLE' })
      .where(eq(results.examId, ex.examId))
    // Fails the second history-appending update of the run, whichever row it is.
    await env.ctx.db.execute(sql`
      create or replace function app.d27_fail_second() returns trigger language plpgsql as $$
      begin
        if new.exam_id = '${sql.raw(ex.examId)}' and jsonb_array_length(new.history) > 0
          and (select count(*) from app.results where exam_id = new.exam_id and jsonb_array_length(history) > 0) >= 1
        then raise exception 'd27 injected failure'; end if;
        return new;
      end $$`)
    await env.ctx.db.execute(sql`drop trigger if exists d27_fail_second on app.results`)
    await env.ctx.db.execute(
      sql`create trigger d27_fail_second before update on app.results for each row execute function app.d27_fail_second()`,
    )
    try {
      const r = await h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'will fail' }, admin.token)
      expect(r.status).toBe(500)
    } finally {
      await env.ctx.db.execute(sql`drop trigger d27_fail_second on app.results`)
      await env.ctx.db.execute(sql`drop function app.d27_fail_second()`)
    }
    const rows = await env.ctx.db.select().from(results).where(eq(results.examId, ex.examId))
    for (const row of rows) {
      expect(row.history).toHaveLength(0)
      expect(Number(row.percentage)).toBe(77)
    }
    const [aud] = await env.ctx.db.execute<{ n: number }>(
      sql`select count(*)::int as n from app.audit_logs where action = 'results.recompute' and entity_id = ${ex.examId}`,
    )
    expect(aud!.n).toBe(0)
    // Nothing is left locked: the next run succeeds.
    const ok = await h.post(`/v1/exams/${ex.examId}/recompute`, { reason: 'retry' }, admin.token)
    expect(ok.body.data).toEqual({ total: 3, changed: 3 })
  })

  it('recompute pages through results', async () => {
    const ex = await submittedExam(5)
    const rs = await env.ctx.db
      .select({ r: results, paper: sessions.paper })
      .from(results)
      .innerJoin(sessions, eq(sessions.id, results.sessionId))
      .where(eq(results.examId, ex.examId))
    const key = await answerKey(env.ctx, [...new Set(rs.flatMap((x) => (x.paper as PaperEntry[]).map((q) => q.qid)))])
    // Real answers that differ per candidate: the k-th candidate gets k+1 right, then one wrong, the rest blank.
    for (const [k, { r, paper }] of rs.entries()) {
      const rowsToInsert = (paper as PaperEntry[]).slice(0, k + 2).map((q, j) => ({
        sessionId: r.sessionId,
        questionId: q.qid,
        optionId: j <= k ? key.get(q.qid)! : q.optionOrder.find((o) => o !== key.get(q.qid))!,
      }))
      await env.ctx.db.insert(sessionAnswers).values(rowsToInsert)
    }
    const exam = await getExam(env.ctx.db, ex.examId)
    const run = async (pageSize: number) => {
      // Stale stored scores, as after an answer-key fix: every result changes.
      await env.ctx.db
        .update(results)
        .set({ percentage: 77, totalScore: 4, eligibility: 'ELIGIBLE', history: [] })
        .where(eq(results.examId, ex.examId))
      const out = await env.ctx.db.transaction((tx) =>
        recomputeExam(env.ctx, tx, exam, { actorId: admin.id, reason: 'paged', pageSize }),
      )
      const rows = await env.ctx.db.select().from(results).where(eq(results.examId, ex.examId))
      return {
        out,
        rows: rows
          .sort((x, y) => x.candidateId.localeCompare(y.candidateId))
          .map((r) => ({
            candidateId: r.candidateId,
            history: r.history.length,
            percentage: r.percentage,
            totalScore: r.totalScore,
            eligibility: r.eligibility,
            sectionScores: r.sectionScores,
            failedSections: r.failedSections,
            thresholdsUsed: r.thresholdsUsed,
          })),
      }
    }
    const paged = await run(2)
    expect(paged.out).toEqual({ total: 5, changed: 5 })
    for (const r of paged.rows) expect(r.history).toBe(1)
    // Scores come from real answers: non-zero and distinct, so losing any page's answers or key entries changes a row.
    for (const r of paged.rows) expect(Number(r.percentage)).toBeGreaterThan(0)
    expect(new Set(paged.rows.map((r) => Number(r.percentage))).size).toBe(5)
    const whole = await run(1000)
    expect(whole.out).toEqual(paged.out)
    expect(paged.rows).toEqual(whole.rows)
  })
})

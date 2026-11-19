import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { and, eq, questions, results, sql } from '@diu/db'
import { seedSyntheticResults } from '@diu/db/seed'
import { refreshAnalytics } from '../src/core/analytics'
import { createAdmin, departmentId, http, inviteStaff, openExam, programId, setupApp, type TestEnv } from './helpers'

let env: TestEnv
let admin: Awaited<ReturnType<typeof createAdmin>>
beforeAll(async () => {
  env = await setupApp()
  admin = await createAdmin(env)
})
afterAll(async () => env.close())

// Expected values from the deterministic seeder (see seedSyntheticResults).
function expected(n: number, keep: (i: number) => boolean) {
  const rows = Array.from({ length: n }, (_, k) => k + 1)
    .filter(keep)
    .map((i) => ({ i, pct: (i * 37) % 101, dq: i % 50 === 0 }))
  const ok = rows.filter((r) => !r.dq)
  return {
    registrations: rows.length,
    avg: Math.round((ok.reduce((a, r) => a + r.pct, 0) / ok.length) * 100) / 100,
    eligible: ok.filter((r) => r.pct >= 50).length,
    disqualified: rows.filter((r) => r.dq).length,
    high: rows.filter((r) => r.i % 10 === 0).length,
  }
}

describe('analytics materialized views (R-033)', () => {
  it('serves scoped aggregates from the views and refreshes only when data changed', async () => {
    const h = http(env.app, { client: 'console' })
    const { examId, slotId } = await openExam(env, admin.token)
    const cse = await programId(env.ctx, 'CSE')
    const eee = await programId(env.ctx, 'EEE')
    const qs = await env.ctx.db
      .select({ id: questions.id })
      .from(questions)
      .where(eq(questions.status, 'approved'))
      .limit(3)
    const n = 200
    await seedSyntheticResults(env.ctx.db, {
      examId,
      slotId,
      n,
      programIds: [cse, eee],
      questionIds: qs.map((q) => q.id),
    })

    // Views are stale until the refresh job runs.
    const r1 = await refreshAnalytics(env.ctx)
    expect(r1).not.toBeNull()
    // Nothing changed since r1 read the counter → the next run is skipped. Other test files may write concurrently
    // (between r1's read and now), in which case the refresh is correct and must run.
    const seq = async () =>
      (
        await env.ctx.sql<
          { v: string; called: boolean }[]
        >`select last_value::text as v, is_called as called from app.analytics_change_seq`
      )[0]!
    const cur = async () => {
      const r = await seq()
      return r.called ? r.v : '0'
    }
    const before = await cur()
    const r2 = await refreshAnalytics(env.ctx)
    // Race-free: r2 refreshes iff the counter it read differs from what r1 stored (the counter only grows).
    if (r2) expect(r2.seq).not.toBe(r1!.seq)
    else expect(before).toBe(r1!.seq)
    // Deterministic: pin the stored counter to the current value, then the next run is skipped unless a writer raced in.
    const pinned = await cur()
    await env.ctx.redis.set('diu:analytics:seq', pinned)
    const r3 = await refreshAnalytics(env.ctx)
    if (r3) expect(r3.seq).not.toBe(pinned)

    const all = expected(n, () => true)
    const sum = await h.get(`/v1/analytics/summary?exam=${examId}`, admin.token)
    expect(sum.status).toBe(200)
    expect(sum.body.data).toMatchObject({
      registrations: all.registrations,
      started: n,
      completed: n,
      avgPercent: all.avg,
      eligible: all.eligible,
      disqualified: all.disqualified,
    })
    expect(typeof sum.body.data.asOf).toBe('string')

    const integ = await h.get(`/v1/analytics/integrity?exam=${examId}`, admin.token)
    expect(integ.body.data.find((x: { level: string }) => x.level === 'high').n).toBe(all.high)

    const dist = await h.get(`/v1/analytics/distribution?exam=${examId}`, admin.token)
    expect(dist.body.data.reduce((a: number, b: { n: number }) => a + b.n, 0)).toBe(n - all.disqualified)

    const sec = await h.get(`/v1/analytics/sections?exam=${examId}`, admin.token)
    expect(sec.body.data.find((x: { code: string }) => x.code === 'MATH').avg).toBe(all.avg)

    const progs = await h.get(`/v1/analytics/programs?exam=${examId}`, admin.token)
    expect(progs.body.data.map((p: { code: string }) => p.code).sort()).toEqual(['CSE', 'EEE'])

    const tl = await h.get(`/v1/analytics/timeline?exam=${examId}`, admin.token)
    expect(tl.body.data.reduce((a: number, b: { n: number }) => a + b.n, 0)).toBe(n)

    // Items: 3 questions × n answers, correct unless (i + q) % 3 = 0.
    const items = await h.get(`/v1/analytics/items?exam=${examId}`, admin.token)
    expect(items.body.data).toHaveLength(3)
    for (const it of items.body.data as Array<{ served: number }>) expect(it.served).toBe(n)

    // A CSE department head only sees CSE candidates (programIds[i % 2] → CSE when i is even).
    const head = await inviteStaff(env, admin.token, 'dept_head', {
      type: 'department',
      departmentId: (await departmentId(env.ctx, 'CSE')).id,
    })
    const cseOnly = expected(n, (i) => i % 2 === 0)
    const scoped = await h.get(`/v1/analytics/summary?exam=${examId}`, head.token)
    expect(scoped.body.data).toMatchObject({
      registrations: cseOnly.registrations,
      avgPercent: cseOnly.avg,
      eligible: cseOnly.eligible,
    })
    const scopedProgs = await h.get(`/v1/analytics/programs?exam=${examId}`, head.token)
    expect(scopedProgs.body.data.map((p: { code: string }) => p.code)).toEqual(['CSE'])

    // A change (e.g. an integrity decision disqualifies a result) moves the counter → next refresh picks it up.
    await env.ctx.db
      .update(results)
      .set({ disqualified: true })
      .where(and(eq(results.examId, examId), sql`${results.percentage} = 37`))
    expect(await refreshAnalytics(env.ctx)).not.toBeNull()
    const after = await h.get(`/v1/analytics/summary?exam=${examId}`, admin.token)
    const flipped = Array.from({ length: n }, (_, k) => k + 1).filter(
      (i) => (i * 37) % 101 === 37 && i % 50 !== 0,
    ).length
    expect(after.body.data.disqualified).toBe(all.disqualified + flipped)
  })
})

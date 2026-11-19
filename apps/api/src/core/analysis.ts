import { and, eq, exams, inArray, proctorSnapshots, results, sessions, sql } from '@diu/db'
import type { Ctx } from './context'
import { appendEvent, ensureHot } from './sessions'

/**
 * Item statistics (F-QB-10, F-AN-05): % correct, average time and an upper/lower 27 % discrimination index per
 * question, written to questions.stats after an exam closes.
 */
export async function computeItemStats(ctx: Ctx, examId: string) {
  const rows = await ctx.db.execute<{
    question_id: string
    p_correct: number
    avg_time_ms: number
    served: number
    discrimination: number | null
  }>(sql`
    with scored as (
      select a.question_id, a.time_ms, coalesce(o.is_correct, false) as correct, r.percentage,
             ntile(100) over (partition by a.question_id order by r.percentage) as pct_rank
      from app.session_answers a
      join app.sessions s on s.id = a.session_id and s.exam_id = ${examId} and s.status <> 'active'
      join app.results r on r.session_id = s.id and not r.disqualified
      left join app.question_options o on o.id = a.option_id
    )
    select question_id,
           avg(case when correct then 1.0 else 0 end)::float as p_correct,
           avg(time_ms)::float as avg_time_ms,
           count(*)::int as served,
           (avg(case when correct then 1.0 else 0 end) filter (where pct_rank > 73)
            - avg(case when correct then 1.0 else 0 end) filter (where pct_rank <= 27))::float as discrimination
    from scored group by question_id`)
  for (const r of rows) {
    await ctx.db.execute(
      sql`update app.questions set stats = ${JSON.stringify({ pCorrect: r.p_correct, avgTimeMs: r.avg_time_ms, served: r.served, discrimination: r.discrimination, examId, at: new Date().toISOString() })}::jsonb where id = ${r.question_id}`,
    )
  }
  return rows.length
}

export interface CollusionPair {
  a: string
  b: string
  sharedWrong: number
  overlap: number
  sameIp: boolean
}

/**
 * Detector #17 (post-exam, flag only): pairs of sessions with many identical WRONG answers on the same questions,
 * strengthened by a shared IP. Done in SQL with a self-join on (question, chosen wrong option).
 */
export async function detectCollusion(
  ctx: Ctx,
  examId: string,
  opts: { minSharedWrong?: number; minRatio?: number } = {},
) {
  const minShared = opts.minSharedWrong ?? 5
  const minRatio = opts.minRatio ?? 0.6
  const pairs = await ctx.db.execute<{
    a: string
    b: string
    shared_wrong: number
    overlap: number
    same_ip: boolean
  }>(sql`
    with wrong as (
      select a.session_id, a.question_id, a.option_id
      from app.session_answers a
      join app.sessions s on s.id = a.session_id and s.exam_id = ${examId} and s.status <> 'active'
      join app.question_options o on o.id = a.option_id and not o.is_correct
    ),
    shared as (
      select w1.session_id as a, w2.session_id as b, count(*)::int as shared_wrong
      from wrong w1 join wrong w2 on w1.question_id = w2.question_id and w1.option_id = w2.option_id and w1.session_id < w2.session_id
      group by 1, 2 having count(*) >= ${minShared}
    ),
    overlap as (
      select sh.a, sh.b, sh.shared_wrong,
        (select count(*) from app.session_answers x join app.session_answers y on x.question_id = y.question_id
          where x.session_id = sh.a and y.session_id = sh.b and x.option_id is not null and y.option_id is not null)::int as overlap
      from shared sh
    )
    select o.a, o.b, o.shared_wrong, o.overlap, (sa.ip is not null and sa.ip = sb.ip) as same_ip
    from overlap o join app.sessions sa on sa.id = o.a join app.sessions sb on sb.id = o.b
    where o.overlap > 0 and o.shared_wrong::float / o.overlap >= ${minRatio * 0.5} `)
  const flagged: CollusionPair[] = []
  for (const p of pairs) {
    const ratio = p.overlap ? p.shared_wrong / p.overlap : 0
    if (ratio < minRatio && !(p.same_ip && ratio >= minRatio * 0.5)) continue
    flagged.push({ a: p.a, b: p.b, sharedWrong: p.shared_wrong, overlap: p.overlap, sameIp: p.same_ip })
    for (const [me, other] of [
      [p.a, p.b],
      [p.b, p.a],
    ] as const) {
      const meta = await ensureHot(ctx, me)
      await appendEvent(ctx, me, meta, {
        type: 'collusion_suspected',
        payload: { source: 'server', with: other, sharedWrong: p.shared_wrong, overlap: p.overlap, sameIp: p.same_ip },
      })
      await ctx.db.execute(
        sql`update app.sessions set violation_counts = jsonb_set(violation_counts, '{collusion_suspected}', to_jsonb(coalesce((violation_counts->>'collusion_suspected')::int, 0) + 1)) where id = ${me}`,
      )
      await ctx.db
        .update(results)
        .set({ integrityStatus: 'flagged' })
        .where(and(eq(results.sessionId, me), eq(results.integrityStatus, 'clear')))
    }
  }
  return flagged
}

/** Retention (§12.6, §13.5): snapshots deleted 90 days after release. */
export async function purgeRetention(ctx: Ctx, snapshotDays = 90) {
  const old = await ctx.db
    .select({ id: proctorSnapshots.id, key: proctorSnapshots.objectKey })
    .from(proctorSnapshots)
    .innerJoin(sessions, eq(sessions.id, proctorSnapshots.sessionId))
    .innerJoin(exams, eq(exams.id, sessions.examId))
    .where(sql`${exams.releasedAt} < now() - make_interval(days => ${snapshotDays})`)
    .limit(5000)
  if (old.length === 0) return 0
  if (ctx.storage.enabled) await ctx.storage.remove(old.map((o) => o.key))
  await ctx.db.delete(proctorSnapshots).where(
    inArray(
      proctorSnapshots.id,
      old.map((o) => o.id),
    ),
  )
  return old.length
}

/** Post-exam analysis for exams that closed and haven't been analysed yet. */
export async function analyseClosedExams(ctx: Ctx) {
  const due = await ctx.db.execute<{ id: string }>(sql`
    select id from app.exams where status in ('closed', 'results_released') and analysed_at is null limit 5`)
  for (const e of due) {
    await computeItemStats(ctx, e.id)
    const pairs = await detectCollusion(ctx, e.id)
    await ctx.db.update(exams).set({ analysedAt: new Date() }).where(eq(exams.id, e.id))
    ctx.log.info({ examId: e.id, collusionPairs: pairs.length }, 'post-exam analysis done')
  }
  return due.length
}

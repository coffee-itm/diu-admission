import { sql } from 'drizzle-orm'
import type { Db } from '../client'

/**
 * Dev/test only: N synthetic, deterministic finished candidates for an existing exam + slot (users, profiles,
 * registrations, sessions, results and `answersPer` answers each). Set-based SQL so 30k rows take seconds.
 * Candidate i (1-based): program = programIds[i % k], percentage = (i·37) mod 101, disqualified when i % 50 = 0,
 * risk high when i % 10 = 0, medium when i % 5 = 0; answer correct unless (i + q) % 3 = 0.
 */
export async function seedSyntheticResults(
  db: Db,
  opts: { examId: string; slotId: string; n: number; programIds: string[]; questionIds?: string[]; tag?: string },
) {
  const tag = opts.tag ?? Math.random().toString(36).slice(2, 8)
  const programs = sql`array[${sql.join(
    opts.programIds.map((p) => sql`${p}::uuid`),
    sql`, `,
  )}]`
  await db.transaction(async (tx) => {
    await tx.execute(sql`create temp table synth on commit drop as
      select i, gen_random_uuid() as uid, gen_random_uuid() as rid, gen_random_uuid() as sid,
        (${programs})[1 + i % ${opts.programIds.length}] as pid,
        ((i * 37) % 101)::numeric as pct,
        (i % 50 = 0) as dq,
        case when i % 10 = 0 then 'high' when i % 5 = 0 then 'medium' else 'low' end as risk,
        now() - interval '3 hours' + (i % 60) * interval '1 minute' as started
      from generate_series(1, ${opts.n}) i`)
    await tx.execute(sql`insert into app.users (id, email, name, password_hash, role, email_verified_at)
      select uid, 'synth.' || ${tag} || '.' || i || '@load.test', 'Synthetic Candidate', 'x', 'candidate', now() from synth`)
    await tx.execute(sql`insert into app.candidate_profiles (user_id, full_name, phone, program_id, ssc_gpa, hsc_gpa, hsc_group)
      select uid, 'Synthetic Candidate', '+8801700000000', pid, 5, 5, 'science' from synth`)
    await tx.execute(sql`insert into app.registrations (id, exam_id, slot_id, candidate_id)
      select rid, ${opts.examId}, ${opts.slotId}, uid from synth`)
    await tx.execute(sql`insert into app.sessions (id, registration_id, exam_id, candidate_id, status, started_at, deadline_at, submitted_at, paper, session_key_enc, device_id, declaration_at, risk_level)
      select sid, rid, ${opts.examId}, uid, 'submitted', started, started + interval '1 hour', started + interval '40 minutes', '[]'::jsonb, 'synthetic', 'synthetic-device', started, risk from synth`)
    await tx.execute(sql`insert into app.results (id, session_id, exam_id, candidate_id, program_id, section_scores, total_score, total_questions, percentage, eligibility, time_taken_sec, submitted_at, thresholds_used, disqualified)
      select gen_random_uuid(), sid, ${opts.examId}, uid, pid,
        jsonb_build_object('MATH', jsonb_build_object('correct', 3, 'wrong', 2, 'total', 6, 'score', 3, 'percent', pct),
                           'LOGIC', jsonb_build_object('correct', 3, 'wrong', 2, 'total', 6, 'score', 3, 'percent', (pct + 20) % 101)),
        round(pct * 12 / 100, 2), 12, pct,
        case when pct >= 50 then 'ELIGIBLE' when pct >= 40 then 'CONDITIONALLY_ELIGIBLE' else 'NOT_ELIGIBLE' end,
        2400, started + interval '40 minutes', '{}'::jsonb, dq
      from synth`)
    if (opts.questionIds?.length) {
      const qs = sql`array[${sql.join(
        opts.questionIds.map((q) => sql`${q}::uuid`),
        sql`, `,
      )}]`
      await tx.execute(sql`insert into app.session_answers (session_id, question_id, option_id, time_ms)
        select s.sid, q.qid, case when (s.i + q.n) % 3 = 0 then null else o.id end, 20000 + ((s.i * 7 + q.n * 13) % 40) * 1000
        from synth s
        cross join lateral unnest(${qs}) with ordinality as q(qid, n)
        left join lateral (select id from app.question_options where question_id = q.qid and is_correct limit 1) o on true`)
    }
  })
  return { tag, n: opts.n }
}

import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { and, departments, eq, programs, sql, type SQL } from '@diu/db'
import { scopeFilter, SECTION_NAMES, type Actor, type SectionCode } from '@diu/domain'
import { analyticsQuery } from '@diu/schemas'
import { ok } from '../../lib/http'
import { programScope } from '../../lib/scope'
import { analyticsAsOf } from '../../core/analytics'

// F-AN-01…03. Reads the §8.5 materialized views (refreshed by the worker every minute when something changed;
// `asOf` on the summary says when). Grain is (exam, program), so role scope (§3.2) is applied by joining
// programs + departments here, and averages are re-aggregated from sum + count.
const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx
  type Q = { exam: string; facultyId?: string; departmentId?: string; programId?: string }
  const scoped = (q: Q, scope: SQL | undefined) =>
    and(
      sql`m.exam_id = ${q.exam}`,
      scope,
      q.facultyId ? eq(departments.facultyId, q.facultyId) : undefined,
      q.departmentId ? eq(programs.departmentId, q.departmentId) : undefined,
      q.programId ? eq(programs.id, q.programId) : undefined,
    )!
  const from = (view: string) =>
    sql.raw(
      `app.${view} m join app.programs on programs.id = m.program_id join app.departments on departments.id = programs.department_id`,
    )
  const where = (req: { actor: Actor | null; query: Q }) =>
    scoped(req.query, programScope(req.actor!, 'analytics.view'))

  app.get(
    '/analytics/summary',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      if (scopeFilter(req.actor!, 'analytics.view').kind === 'author') return ok(null)
      const [r] = await ctx.db.execute<{
        registrations: number
        verified: number
        started: number
        completed: number
        terminated: number
        avgPercent: number | null
        eligible: number
        conditional: number
        notEligible: number
        disqualified: number
      }>(sql`
      select coalesce(sum(registrations), 0)::int as registrations, coalesce(sum(verified), 0)::int as verified,
        coalesce(sum(started), 0)::int as started, coalesce(sum(completed), 0)::int as completed,
        coalesce(sum(terminated), 0)::int as terminated,
        round(sum(pct_sum) / nullif(sum(pct_n), 0), 2)::float as "avgPercent",
        coalesce(sum(eligible), 0)::int as eligible, coalesce(sum(conditional), 0)::int as conditional,
        coalesce(sum(not_eligible), 0)::int as "notEligible", coalesce(sum(disqualified), 0)::int as disqualified
      from ${from('mv_program_breakdown')} where ${where(req)}`)
      const row = r!
      return ok({
        ...row,
        completionRate: row.started ? Math.round((row.completed / row.started) * 1000) / 10 : 0,
        asOf: await analyticsAsOf(ctx),
      })
    },
  )

  app.get(
    '/analytics/sections',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const rows = await ctx.db.execute<{ code: string; avg: number; n: number }>(sql`
      select m.section_code as code, round(sum(m.pct_sum) / nullif(sum(m.n), 0), 2)::float as avg, sum(m.n)::int as n
      from ${from('mv_section_averages')} where ${where(req)} group by m.section_code`)
      return ok(rows.map((r) => ({ ...r, name: SECTION_NAMES[r.code as SectionCode] ?? r.code })))
    },
  )

  app.get(
    '/analytics/distribution',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const rows = await ctx.db.execute<{ bucket: number; n: number }>(sql`
      select m.bucket, sum(m.n)::int as n from ${from('mv_score_distribution')} where ${where(req)} group by m.bucket`)
      const buckets = Array.from({ length: 10 }, (_, i) => ({
        range: `${i * 10}–${i * 10 + 10}%`,
        from: i * 10,
        n: rows.find((r) => r.bucket === i * 10)?.n ?? 0,
      }))
      return ok(buckets)
    },
  )

  app.get(
    '/analytics/programs',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const rows = await ctx.db.execute<{
        programId: string
        code: string
        name: string
        registered: number
        completed: number
        avgPercent: number | null
        eligible: number
      }>(sql`
      select programs.id as "programId", programs.code, programs.name, m.registrations as registered, m.results as completed,
        round(m.pct_sum / nullif(m.pct_n, 0), 2)::float as "avgPercent", m.eligible
      from ${from('mv_program_breakdown')} where ${where(req)} order by programs.code`)
      return ok(rows)
    },
  )

  app.get(
    '/analytics/timeline',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const rows = await ctx.db.execute<{ at: string; n: number }>(sql`
      select to_char(m.at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at, sum(m.n)::int as n
      from ${from('mv_submission_timeline')} where ${where(req)} group by m.at order by m.at`)
      return ok(rows)
    },
  )

  app.get(
    '/analytics/integrity',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const [r] = await ctx.db.execute<{ low: number; medium: number; high: number }>(sql`
      select coalesce(sum(risk_low), 0)::int as low, coalesce(sum(risk_medium), 0)::int as medium, coalesce(sum(risk_high), 0)::int as high
      from ${from('mv_program_breakdown')} where ${where(req)}`)
      return ok((['low', 'medium', 'high'] as const).map((level) => ({ level, n: r?.[level] ?? 0 })))
    },
  )

  // F-AN-05 (basic): per-item % correct and average time; faculty members only see their own questions.
  app.get(
    '/analytics/items',
    { onRequest: app.guard('analytics.view'), schema: { querystring: analyticsQuery } },
    async (req) => {
      const f = scopeFilter(req.actor!, 'analytics.view')
      const authorOnly = f.kind === 'author' ? sql`and q.author_id = ${f.authorId}` : sql``
      const dep =
        f.kind === 'department'
          ? sql`and q.department_id in (${sql.join(
              f.departmentIds.map((d) => sql`${d}`),
              sql`, `,
            )})`
          : f.kind === 'faculty'
            ? sql`and d.faculty_id in (${sql.join(
                f.facultyIds.map((d) => sql`${d}`),
                sql`, `,
              )})`
            : sql``
      const rows = await ctx.db.execute<{
        id: string
        stem: string
        section: string
        difficulty: string
        served: number
        correct_pct: number
        avg_time_ms: number
      }>(sql`
      select q.id, left(q.stem, 140) as stem, s.code as section, q.difficulty, m.served,
        round(100.0 * m.correct / nullif(m.served, 0), 1)::float as correct_pct,
        round(m.time_sum::numeric / nullif(m.served, 0))::int as avg_time_ms
      from app.mv_item_stats m
      join app.questions q on q.id = m.question_id
      join app.sections s on s.id = q.section_id
      join app.departments d on d.id = q.department_id
      where m.exam_id = ${req.query.exam} ${authorOnly} ${dep}
      order by correct_pct asc
      limit 500`)
      return ok(rows)
    },
  )
}
export default routes

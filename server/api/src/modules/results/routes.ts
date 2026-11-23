import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { stringify } from 'csv-stringify/sync'
import { z } from 'zod'
import {
  and,
  asc,
  candidateProfiles,
  departments,
  eq,
  ilike,
  or,
  programs,
  results,
  sessions,
  sql,
  users,
} from '@diu/db'
import { rankMerit } from '@diu/domain'
import { resultsQuery } from '@diu/schemas'
import { writeAudit } from '../../core/audit'
import { ok } from '../../lib/http'
import { programScope } from '../../lib/scope'
import type { Actor } from '@diu/domain'

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  async function fetchResults(actor: Actor, q: { exam: string; program?: string; eligibility?: string; q?: string }) {
    const conds = [eq(results.examId, q.exam), programScope(actor, 'results.view')]
    if (q.program) conds.push(eq(results.programId, q.program))
    if (q.eligibility) conds.push(eq(results.eligibility, q.eligibility))
    if (q.q) conds.push(or(ilike(candidateProfiles.fullName, `%${q.q}%`), ilike(users.email, `%${q.q}%`)))
    const rows = await ctx.db
      .select({
        r: results,
        name: candidateProfiles.fullName,
        email: users.email,
        phone: candidateProfiles.phone,
        programCode: programs.code,
        riskLevel: sessions.riskLevel,
      })
      .from(results)
      .innerJoin(users, eq(users.id, results.candidateId))
      .innerJoin(candidateProfiles, eq(candidateProfiles.userId, results.candidateId))
      .innerJoin(programs, eq(programs.id, results.programId))
      .innerJoin(departments, eq(departments.id, programs.departmentId))
      .innerJoin(sessions, eq(sessions.id, results.sessionId))
      .where(and(...conds))
      .orderBy(asc(programs.code))
      .limit(50_000)
    // Merit rank per program (F-RS-08), excluding disqualified.
    const byProgram = new Map<string, typeof rows>()
    for (const r of rows) byProgram.set(r.r.programId, [...(byProgram.get(r.r.programId) ?? []), r])
    const rank = new Map<string, number>()
    for (const list of byProgram.values()) {
      for (const x of rankMerit(
        list.map((l) => ({
          id: l.r.id,
          percentage: Number(l.r.percentage),
          timeTakenSec: l.r.timeTakenSec,
          submittedAt: l.r.submittedAt,
          disqualified: l.r.disqualified,
        })),
      ))
        rank.set(x.id, x.rank)
    }
    return rows
      .map((x) => ({
        id: x.r.id,
        sessionId: x.r.sessionId,
        candidateId: x.r.candidateId,
        candidateName: x.name,
        candidateEmail: x.email,
        phone: x.phone,
        programId: x.r.programId,
        programCode: x.programCode,
        totalScore: Number(x.r.totalScore),
        totalQuestions: x.r.totalQuestions,
        percentage: Number(x.r.percentage),
        eligibility: x.r.eligibility,
        failedSections: x.r.failedSections,
        sectionScores: x.r.sectionScores,
        timeTakenSec: x.r.timeTakenSec,
        submittedAt: x.r.submittedAt.toISOString(),
        status: x.r.status as 'withheld' | 'released',
        disqualified: x.r.disqualified,
        integrityStatus: x.r.integrityStatus,
        riskLevel: x.riskLevel,
        rank: rank.get(x.r.id),
      }))
      .sort((a, b) => a.programCode.localeCompare(b.programCode) || (a.rank ?? 1e9) - (b.rank ?? 1e9))
  }

  // F-RS-03 — preview before release.
  app.get('/results', { onRequest: app.guard('results.view'), schema: { querystring: resultsQuery } }, async (req) => {
    const rows = await fetchResults(req.actor!, req.query)
    const start = Number(req.query.cursor ?? 0) || 0
    return ok(rows.slice(start, start + req.query.limit), {
      total: rows.length,
      nextCursor: start + req.query.limit < rows.length ? String(start + req.query.limit) : null,
    })
  })

  app.get(
    '/results/merit',
    { onRequest: app.guard('results.view'), schema: { querystring: z.object({ exam: z.uuid(), program: z.uuid() }) } },
    async (req) => {
      const rows = (await fetchResults(req.actor!, req.query)).filter((r) => r.rank !== undefined)
      return ok(rows)
    },
  )

  app.get(
    '/results/export.csv',
    {
      onRequest: app.guard('results.view'),
      schema: { querystring: z.object({ exam: z.uuid(), program: z.uuid().optional() }) },
    },
    async (req, reply) => {
      const rows = await fetchResults(req.actor!, req.query)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'results.export',
        entity: 'exam',
        entityId: req.query.exam,
        diff: { rows: rows.length, program: req.query.program ?? null },
        ip: req.ip,
      })
      const csv = stringify(
        rows.map((r) => ({
          rank: r.rank ?? '',
          program: r.programCode,
          name: r.candidateName,
          email: r.candidateEmail,
          phone: r.phone,
          score: r.totalScore,
          total: r.totalQuestions,
          percentage: r.percentage.toFixed(2),
          eligibility: r.eligibility,
          failed_sections: r.failedSections.join(';'),
          time_taken_sec: r.timeTakenSec,
          submitted_at: r.submittedAt,
          disqualified: r.disqualified ? 'yes' : 'no',
          integrity: r.integrityStatus,
          status: r.status,
        })),
        { header: true },
      )
      reply
        .header('content-type', 'text/csv; charset=utf-8')
        .header('content-disposition', `attachment; filename="results-${req.query.exam}.csv"`)
      return reply.send(csv)
    },
  )

  void sql
}
export default routes

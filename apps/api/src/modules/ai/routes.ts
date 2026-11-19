import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import {
  and,
  asc,
  departments,
  disconnects,
  eq,
  exams,
  isNotNull,
  ne,
  questions,
  sessionAnswers,
  sessionEvents,
  sessions,
  sections,
  sql,
} from '@diu/db'
import { authorize, DIFFICULTIES, scopeFilter, SECTION_CODES, SECTION_NAMES, type Actor } from '@diu/domain'
import { AI_TASKS, chat, data, DEFAULT_AI, embed, extractJson, keyHint, loadAi, saveAi } from '../../core/ai'
import { writeAudit } from '../../core/audit'
import { ASK_VIEWS, guardSql } from '../../core/sqlGuard'
import { AppError, forbidden } from '../../lib/errors'
import { ok } from '../../lib/http'
import { assertCan } from '../../plugins/auth'
import { departmentResource, insertQuestion, loadQuestion, resourceOf, sectionId } from '../questions/service'
import { approvedCounts } from '../exams/service'
import type { Ctx } from '../../core/context'
import { embedQuestion, similarTo } from '../../core/embeddings'
export { embedQuestion }

const genItem = z.object({
  stem: z.string().min(5).max(2000),
  options: z.array(z.string().min(1).max(500)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().max(2000).default(''),
})
const genOut = z.object({ questions: z.array(genItem).min(1).max(20) })

/** CTE prefix that shadows every view with a scope-filtered version (scoped Deans/Heads). */
async function scopeCtes(ctx: Ctx, actor: Actor): Promise<string> {
  const f = scopeFilter(actor, 'analytics.view')
  if (f.kind === 'all') return ''
  if (f.kind === 'none' || f.kind === 'author')
    throw forbidden('Ask the data needs faculty or department analytics access')
  const progs = await ctx.db.execute<{ code: string; dcode: string }>(sql`
    select p.code, d.code as dcode from app.programs p join app.departments d on d.id = p.department_id
    where ${
      f.kind === 'faculty'
        ? sql`d.faculty_id in (${sql.join(
            f.facultyIds.map((x) => sql`${x}`),
            sql`, `,
          )})`
        : sql`d.id in (${sql.join(
            f.departmentIds.map((x) => sql`${x}`),
            sql`, `,
          )})`
    }`)
  const q = (xs: string[]) => (xs.length ? xs.map((x) => `'${x.replace(/'/g, "''")}'`).join(',') : `''`)
  const pc = q(progs.map((p) => p.code))
  const dc = q([...new Set(progs.map((p) => p.dcode))])
  return `with v_results as (select * from app.v_results where program_code in (${pc})),
    v_section_scores as (select * from app.v_section_scores where program_code in (${pc})),
    v_sessions as (select * from app.v_sessions where program_code in (${pc})),
    v_registrations as (select * from app.v_registrations where program_code in (${pc})),
    v_items as (select * from app.v_items where department_code in (${dc})) `
}

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx
  const aiRate = {
    rateLimit: {
      max: 30,
      timeWindow: '1 hour',
      keyGenerator: (req: { actor?: { id: string } | null; ip: string }) => req.actor?.id ?? req.ip,
    },
  }

  // §14.1 — provider settings (Admin only). The key is write-only.
  app.get('/settings/ai', { onRequest: app.guard('settings.manage') }, async () => {
    const { settings: s, apiKey } = await loadAi(ctx)
    const [{ used } = { used: 0 }] = await ctx.db.execute<{ used: number }>(
      sql`select coalesce(sum(coalesce(tokens_in,0)+coalesce(tokens_out,0)),0)::int as used from app.ai_jobs where created_at >= date_trunc('month', now())`,
    )
    return ok({ ...s, apiKey: keyHint(apiKey), tasks: AI_TASKS, usedThisMonth: used })
  })
  app.put(
    '/settings/ai',
    {
      onRequest: app.guard('settings.manage'),
      schema: {
        body: z.object({
          enabled: z.boolean(),
          baseUrl: z.url(),
          apiKey: z.string().max(500).nullable().optional(),
          models: z.partialRecord(z.enum(AI_TASKS), z.string().max(200)).default({}),
          temperature: z.number().min(0).max(2).default(DEFAULT_AI.temperature),
          maxTokens: z.number().int().min(100).max(32_000).default(DEFAULT_AI.maxTokens),
          monthlyTokenBudget: z.number().int().min(0).default(DEFAULT_AI.monthlyTokenBudget),
        }),
      },
    },
    async (req) => {
      const { apiKey, ...value } = req.body
      const models = Object.fromEntries(Object.entries(value.models).filter(([, v]) => v.trim()))
      await saveAi(ctx, { ...value, models }, apiKey === undefined ? undefined : apiKey || null)
      await writeAudit(ctx.db, {
        actorId: req.actor!.id,
        action: 'settings.ai_update',
        entity: 'settings',
        entityId: 'ai',
        diff: { ...value, models, apiKey: apiKey === undefined ? 'unchanged' : apiKey ? 'replaced' : 'removed' },
        ip: req.ip,
      })
      return ok({ ok: true })
    },
  )
  app.post('/settings/ai/test', { onRequest: app.guard('settings.manage') }, async (req) => {
    const { settings: s } = await loadAi(ctx)
    const results: Record<string, { ok: boolean; detail: string }> = {}
    for (const task of AI_TASKS) {
      if (!s.models[task]) continue
      try {
        if (task === 'embedding') {
          const r = await embed(ctx, ['test'], req.actor!.id)
          results[task] = { ok: true, detail: `${r.vectors[0]!.length} dimensions` }
        } else {
          const r = await chat(ctx, task, {
            system: 'Reply with the single word OK.',
            user: 'Ping',
            requestedBy: req.actor!.id,
          })
          results[task] = { ok: true, detail: r.text.slice(0, 40) }
        }
      } catch (e) {
        results[task] = { ok: false, detail: (e as Error).message }
      }
    }
    return ok(results)
  })

  // AI-01 — generation → drafts tagged ai_generated, normal review applies, duplicate check runs.
  app.post(
    '/ai/questions/generate',
    {
      onRequest: app.guard('question.ai'),
      config: aiRate,
      schema: {
        body: z.object({
          sectionCode: z.enum(SECTION_CODES),
          difficulty: z.enum(DIFFICULTIES),
          topic: z.string().trim().min(2).max(200),
          count: z.number().int().min(1).max(10),
          departmentId: z.uuid(),
        }),
      },
    },
    async (req) => {
      const b = req.body
      assertCan(req.actor, 'question.ai', await departmentResource(ctx.db, b.departmentId))
      const system = `Write ${b.count} original multiple-choice questions for a university admission aptitude test.
Section: ${SECTION_NAMES[b.sectionCode]}. Difficulty: ${b.difficulty}. Each question has exactly 4 distinct options and exactly one correct answer.
Return JSON: {"questions":[{"stem":"…","options":["…","…","…","…"],"correctIndex":0,"explanation":"…"}]}`
      let parsed: z.infer<typeof genOut> | null = null
      let lastErr = ''
      for (let attempt = 0; attempt < 2 && !parsed; attempt++) {
        const r = await chat(ctx, 'generation', {
          system,
          user: `${data('topic', b.topic)}${lastErr ? `\nYour previous reply was invalid: ${lastErr}. Fix it.` : ''}`,
          json: true,
          requestedBy: req.actor!.id,
          input: b,
        })
        try {
          const g = genOut.parse(extractJson(r.text))
          if (g.questions.some((q) => new Set(q.options.map((o) => o.toLowerCase())).size !== 4))
            throw new Error('options must be unique')
          parsed = g
        } catch (e) {
          lastErr = (e as Error).message.slice(0, 300)
        }
      }
      if (!parsed)
        throw new AppError('CONFLICT', 'The AI reply was not valid. Try again or rephrase the topic.', {
          reason: 'AI_INVALID',
          detail: lastErr,
        })
      const ids: string[] = []
      await ctx.db.transaction(async (tx) => {
        const sid = await sectionId(tx, b.sectionCode)
        for (const q of parsed!.questions.slice(0, b.count)) {
          const row = await insertQuestion(tx, {
            sectionId: sid,
            departmentId: b.departmentId,
            authorId: req.actor!.id,
            stem: q.stem,
            options: q.options,
            correctIndex: q.correctIndex,
            difficulty: b.difficulty,
            explanation: q.explanation,
            tags: ['ai_generated', b.topic.slice(0, 40)],
          })
          ids.push(row.id)
        }
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'ai.generate',
          entity: 'question',
          diff: { count: ids.length, section: b.sectionCode },
          ip: req.ip,
        })
      })
      const duplicates: Array<{ id: string; similarTo: string; similarity: number }> = []
      for (const id of ids) {
        try {
          if (await embedQuestion(ctx, id))
            for (const s of await similarTo(ctx, id, 3))
              if (s.duplicate) duplicates.push({ id, similarTo: s.id, similarity: s.similarity })
        } catch {
          /* embedding is best-effort */
        }
      }
      return ok({ created: ids, duplicates })
    },
  )

  // AI-02 — improve / validate.
  app.post(
    '/ai/questions/:id/improve',
    { onRequest: app.guard('question.ai'), config: aiRate, schema: { params: z.object({ id: z.uuid() }) } },
    async (req) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      assertCan(req.actor, 'question.view_key', resourceOf(r))
      const opts = await ctx.db.execute<{ label: string; text: string; is_correct: boolean }>(
        sql`select label, text, is_correct from app.question_options where question_id = ${r.q.id} order by label`,
      )
      const out = await chat(ctx, 'generation', {
        system: `Review this admission-test MCQ. Check: ambiguity, exactly one correct answer, distractor quality, grammar, difficulty fit (${r.q.difficulty}).
Return JSON: {"issues":["…"],"verdict":"good|revise","suggestion":{"stem":"…","options":["…","…","…","…"],"correctIndex":0,"explanation":"…"}}`,
        user: data('question', {
          section: r.sectionCode,
          stem: r.q.stem,
          options: opts.map((o) => o.text),
          correctIndex: opts.findIndex((o) => o.is_correct),
          explanation: r.q.explanation,
        }),
        json: true,
        requestedBy: req.actor!.id,
        input: { questionId: r.q.id },
      })
      const parsed = z
        .object({
          issues: z.array(z.string()).default([]),
          verdict: z.string().default('revise'),
          suggestion: genItem.partial().optional(),
        })
        .safeParse(extractJson(out.text))
      if (!parsed.success)
        throw new AppError('CONFLICT', 'The AI reply was not valid. Try again.', { reason: 'AI_INVALID' })
      return ok(parsed.data)
    },
  )

  // AI-04 / F-QB-07
  app.get(
    '/questions/:id/similar',
    { onRequest: app.guard('question.view'), schema: { params: z.object({ id: z.uuid() }) } },
    async (req) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      assertCan(req.actor, 'question.view', resourceOf(r))
      if (!r.q.embedding) await embedQuestion(ctx, r.q.id).catch(() => false)
      return ok(await similarTo(ctx, r.q.id))
    },
  )

  // AI-03 / F-QB-09 / F-AN-05 — deterministic recommendations, optionally phrased by the model.
  app.get('/ai/recommendations', { onRequest: app.guard('question.view') }, async (req) => {
    const avail = await approvedCounts(ctx.db)
    const exam = (
      await ctx.db.select().from(exams).where(ne(exams.status, 'archived')).orderBy(asc(exams.createdAt))
    ).at(-1)
    const recs: Array<{ kind: string; text: string; section?: string; difficulty?: string; questionId?: string }> = []
    if (exam) {
      for (const s of exam.sections)
        for (const d of DIFFICULTIES) {
          const need = (s.difficultyMix[d] ?? 0) * 10
          const have = avail(s.sectionCode, d)
          if (need > 0 && have < need)
            recs.push({
              kind: 'bank_gap',
              section: s.sectionCode,
              difficulty: d,
              text: `Need ${need - have} more ${d} ${s.sectionCode} questions (have ${have}, target ${need} for "${exam.title}")`,
            })
        }
    }
    const f = scopeFilter(req.actor!, 'question.view')
    const weak = await ctx.db
      .select({ id: questions.id, stem: questions.stem, stats: questions.stats, section: sections.code })
      .from(questions)
      .innerJoin(sections, eq(sections.id, questions.sectionId))
      .innerJoin(departments, eq(departments.id, questions.departmentId))
      .where(
        and(
          eq(questions.status, 'approved'),
          isNotNull(sql`${questions.stats}->>'discrimination'`),
          f.kind === 'author'
            ? eq(questions.authorId, f.authorId)
            : f.kind === 'department'
              ? sql`${questions.departmentId} in (${sql.join(
                  f.departmentIds.map((x) => sql`${x}`),
                  sql`, `,
                )})`
              : f.kind === 'faculty'
                ? sql`${departments.facultyId} in (${sql.join(
                    f.facultyIds.map((x) => sql`${x}`),
                    sql`, `,
                  )})`
                : undefined,
        ),
      )
      .limit(2000)
    for (const w of weak) {
      const st = w.stats as { discrimination?: number; pCorrect?: number }
      if ((st.discrimination ?? 1) < 0.1)
        recs.push({
          kind: 'weak_item',
          questionId: w.id,
          section: w.section,
          text: `Discrimination ${(st.discrimination ?? 0).toFixed(2)} < 0.10 — revise: "${w.stem.slice(0, 70)}"`,
        })
      else if ((st.pCorrect ?? 0.5) > 0.95)
        recs.push({
          kind: 'too_easy',
          questionId: w.id,
          section: w.section,
          text: `${Math.round((st.pCorrect ?? 0) * 100)} % correct — too easy: "${w.stem.slice(0, 70)}"`,
        })
      else if ((st.pCorrect ?? 0.5) < 0.1)
        recs.push({
          kind: 'too_hard',
          questionId: w.id,
          section: w.section,
          text: `${Math.round((st.pCorrect ?? 0) * 100)} % correct — check the key: "${w.stem.slice(0, 70)}"`,
        })
    }
    return ok(recs.slice(0, 100))
  })

  // AI-05 — dashboard insights from aggregates only (no PII), cached 1 h per exam + scope.
  app.post(
    '/ai/insights',
    {
      onRequest: app.guard('analytics.view'),
      config: aiRate,
      schema: { body: z.object({ exam: z.uuid(), refresh: z.boolean().default(false) }) },
    },
    async (req) => {
      const ctes = await scopeCtes(ctx, req.actor!)
      const cacheKey = `diu:ai:insights:${req.body.exam}:${Buffer.from(ctes).toString('base64url').slice(0, 40)}`
      if (!req.body.refresh) {
        const hit = await ctx.redis.get(cacheKey)
        if (hit) return ok(JSON.parse(hit))
      }
      const run = (q: string) => ctx.sql.unsafe(`${ctes}${q}`, [req.body.exam])
      const [summary, bySection, byProgram, risk] = await Promise.all([
        run(
          `select count(*)::int as results, round(avg(percentage)::numeric,1)::float as avg_pct, count(*) filter (where eligibility='ELIGIBLE')::int as eligible, count(*) filter (where eligibility='CONDITIONALLY_ELIGIBLE')::int as conditional, count(*) filter (where disqualified)::int as disqualified from v_results where exam_id = $1`,
        ),
        run(
          `select section_code, round(avg(percent)::numeric,1)::float as avg_pct from v_section_scores where exam_id = $1 and not disqualified group by 1 order by 2`,
        ),
        run(
          `select program_code, count(*)::int as n, round(avg(percentage)::numeric,1)::float as avg_pct from v_results where exam_id = $1 and not disqualified group by 1 order by 3 desc limit 20`,
        ),
        run(`select risk_level, count(*)::int as n from v_sessions where exam_id = $1 group by 1`),
      ])
      const out = await chat(ctx, 'insights', {
        system:
          'From these aggregate admission-test statistics, write 3–5 short, plain-language insights for university staff (what stands out, what to act on). Return JSON: {"insights":["…"]}',
        user: data('stats', { summary: summary[0], bySection, byProgram, risk }),
        json: true,
        requestedBy: req.actor!.id,
        input: { exam: req.body.exam },
      })
      const parsed = z.object({ insights: z.array(z.string().max(500)).min(1).max(8) }).safeParse(extractJson(out.text))
      if (!parsed.success)
        throw new AppError('CONFLICT', 'The AI reply was not valid. Try again.', { reason: 'AI_INVALID' })
      const result = { insights: parsed.data.insights, generatedAt: new Date().toISOString() }
      await ctx.redis.set(cacheKey, JSON.stringify(result), 'EX', 3600)
      return ok(result)
    },
  )

  // AI-06 — Ask the data: one guarded SELECT over curated views, read-only, 5 s timeout, SQL shown to the user.
  app.post(
    '/ai/ask',
    {
      onRequest: app.guard('analytics.view'),
      config: aiRate,
      schema: { body: z.object({ question: z.string().trim().min(5).max(500), exam: z.uuid().optional() }) },
    },
    async (req) => {
      const ctes = await scopeCtes(ctx, req.actor!)
      const schemaText = Object.entries(ASK_VIEWS)
        .map(([v, cols]) => `${v}(${cols})`)
        .join('\n')
      const out = await chat(ctx, 'ask', {
        system: `Translate the staff question into ONE PostgreSQL SELECT over these views only (no schema prefix, no other tables). Always include LIMIT (max 1000).
${req.body.exam ? `Unless told otherwise, filter exam_id = '${req.body.exam}'.` : ''}
Views:\n${schemaText}
Return JSON: {"sql":"…","explanation":"one sentence","chart":{"type":"bar|line|none","x":"column","y":"column"}}`,
        user: data('question', req.body.question),
        json: true,
        requestedBy: req.actor!.id,
        input: { question: req.body.question },
      })
      const parsed = z
        .object({
          sql: z.string().min(10).max(4000),
          explanation: z.string().max(500).default(''),
          chart: z
            .object({ type: z.enum(['bar', 'line', 'none']), x: z.string().optional(), y: z.string().optional() })
            .optional(),
        })
        .safeParse(extractJson(out.text))
      if (!parsed.success)
        throw new AppError('CONFLICT', 'The AI reply was not valid. Try rephrasing.', { reason: 'AI_INVALID' })
      let guarded
      try {
        guarded = guardSql(parsed.data.sql)
      } catch (e) {
        throw new AppError('VALIDATION_FAILED', `The generated query was rejected: ${(e as Error).message}`, {
          sql: parsed.data.sql,
        })
      }
      const rows = await ctx.sql
        .begin(async (tx) => {
          await tx.unsafe(`set transaction read only`)
          await tx.unsafe(`set local statement_timeout = '5s'`)
          await tx.unsafe(`set local search_path = app`)
          const [{ exists } = { exists: false }] = await tx.unsafe<{ exists: boolean }[]>(
            `select exists(select 1 from pg_roles where rolname = 'ai_reader') and pg_has_role(current_user, 'ai_reader', 'member') as exists`,
          )
          if (exists) await tx.unsafe(`set local role ai_reader`)
          return tx.unsafe(`${ctes}${guarded.sql}`)
        })
        .catch((e: Error) => {
          throw new AppError('VALIDATION_FAILED', `The query failed: ${e.message}`, { sql: guarded.sql })
        })
      return ok({
        sql: guarded.sql,
        explanation: parsed.data.explanation,
        chart: parsed.data.chart ?? { type: 'none' },
        columns: rows.columns?.map((c) => c.name) ?? Object.keys(rows[0] ?? {}),
        rows: [...rows].slice(0, 1000),
      })
    },
  )

  // AI-07 — advisory integrity explanation from an anonymous session code; a human decides.
  app.post(
    '/ai/integrity/:sessionId/explain',
    { onRequest: app.guard('integrity.view'), config: aiRate, schema: { params: z.object({ sessionId: z.uuid() }) } },
    async (req) => {
      const [s] = await ctx.db.select().from(sessions).where(eq(sessions.id, req.params.sessionId))
      if (!s) throw new AppError('NOT_FOUND', 'Session not found')
      const [dep] = await ctx.db.execute<{ faculty_id: string; department_id: string }>(
        sql`select d.faculty_id, d.id as department_id from app.candidate_profiles cp join app.programs p on p.id = cp.program_id join app.departments d on d.id = p.department_id where cp.user_id = ${s.candidateId}`,
      )
      if (!authorize(req.actor!, 'integrity.view', { facultyId: dep?.faculty_id, departmentId: dep?.department_id }))
        throw forbidden()
      const events = await ctx.db
        .select({ type: sessionEvents.type, at: sessionEvents.serverTs, payload: sessionEvents.payload })
        .from(sessionEvents)
        .where(eq(sessionEvents.sessionId, s.id))
        .orderBy(asc(sessionEvents.id))
      const dis = await ctx.db.select().from(disconnects).where(eq(disconnects.sessionId, s.id))
      const times = await ctx.db
        .select({ t: sessionAnswers.timeMs, o: sessionAnswers.optionId })
        .from(sessionAnswers)
        .where(eq(sessionAnswers.sessionId, s.id))
      const t0 = s.startedAt.getTime()
      const answered = times.filter((x) => x.o)
      const out = await chat(ctx, 'integrity', {
        system:
          'You help an exam integrity reviewer. Explain in 3–6 sentences what this anonymous exam session shows, distinguishing likely false positives (brief focus loss, short disconnects) from strong signals (automation, devtools, repeated tab switches, collusion). Suggest one of cleared|suspicious|disqualified. You are advisory only. Return JSON: {"summary":"…","suggestedDecision":"cleared|suspicious|disqualified"}',
        user: data('session', {
          code: `S-${s.id.slice(-6).toUpperCase()}`,
          status: s.status,
          terminatedReason: s.terminatedReason,
          riskScore: s.riskScore,
          counts: s.violationCounts,
          timeline: events.slice(0, 300).map((e) => ({
            type: e.type,
            atSec: Math.round((e.at.getTime() - t0) / 1000),
            action: (e.payload as { action?: string }).action,
          })),
          disconnects: dis.map((d) => ({ gapSec: d.serverGapSec, decision: d.decision })),
          answered: answered.length,
          medianTimeMs: answered.length
            ? answered.map((x) => x.t).sort((a, b) => a - b)[Math.floor(answered.length / 2)]
            : null,
          under3s: answered.filter((x) => x.t < 3000).length,
        }),
        json: true,
        requestedBy: req.actor!.id,
        input: { sessionId: s.id },
      })
      const parsed = z
        .object({ summary: z.string().max(3000), suggestedDecision: z.enum(['cleared', 'suspicious', 'disqualified']) })
        .safeParse(extractJson(out.text))
      if (!parsed.success)
        throw new AppError('CONFLICT', 'The AI reply was not valid. Try again.', { reason: 'AI_INVALID' })
      await ctx.redis.set(
        `diu:ai:explain:${s.id}`,
        JSON.stringify({ ...parsed.data, at: new Date().toISOString() }),
        'EX',
        30 * 86400,
      )
      return ok({ ...parsed.data, advisory: true })
    },
  )
}
export default routes

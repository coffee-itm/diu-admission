import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { parse } from 'csv-parse/sync'
import { z } from 'zod'
import {
  and,
  asc,
  departments,
  desc,
  eq,
  ilike,
  inArray,
  lt,
  or,
  questionComments,
  questionOptions,
  questionReviews,
  questions,
  sections,
  sessionAnswers,
  sql,
  users,
  type SQL,
} from '@diu/db'
import { authorize, DIFFICULTIES, scopeFilter, SECTION_CODES, type Actor } from '@diu/domain'
import {
  commentBody,
  qsBool,
  questionBody,
  questionListQuery,
  questionPatch,
  reviewBody,
  type ImportReport,
} from '@diu/schemas'
import { writeAudit } from '../../core/audit'
import { AppError, forbidden, notFound } from '../../lib/errors'
import { decodeCursor, encodeCursor, ok } from '../../lib/http'
import { assertCan } from '../../plugins/auth'
import { embedQuestion } from '../../core/embeddings'
import {
  departmentResource,
  EDITABLE_STATUSES,
  insertQuestion,
  loadQuestion,
  resourceOf,
  reviewAction,
  sectionId,
  stageFor,
  toStaff,
  transition,
} from './service'

const idParam = z.object({ id: z.uuid() })

/** SQL filter for scoped question lists. */
function scopeWhere(
  actor: Actor,
  action: 'question.view' | 'question.review_dept' | 'question.approve_final',
): SQL | undefined {
  const f = scopeFilter(actor, action)
  switch (f.kind) {
    case 'all':
      return undefined
    case 'faculty':
      return f.facultyIds.length ? inArray(departments.facultyId, f.facultyIds) : sql`false`
    case 'department':
      return f.departmentIds.length ? inArray(questions.departmentId, f.departmentIds) : sql`false`
    case 'author':
      return eq(questions.authorId, f.authorId)
    case 'none':
      return sql`false`
  }
}

const baseSelect = (db: typeof import('@diu/db').s) => db

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx
  void baseSelect

  const listQuery = () =>
    ctx.db
      .select({
        q: questions,
        sectionCode: sections.code,
        facultyId: departments.facultyId,
        departmentName: departments.name,
        authorName: users.name,
      })
      .from(questions)
      .innerJoin(sections, eq(sections.id, questions.sectionId))
      .innerJoin(departments, eq(departments.id, questions.departmentId))
      .innerJoin(users, eq(users.id, questions.authorId))

  app.get(
    '/questions',
    { onRequest: app.guard('question.view'), schema: { querystring: questionListQuery } },
    async (req) => {
      const qy = req.query
      const conds: Array<SQL | undefined> = [scopeWhere(req.actor!, 'question.view')]
      if (qy.status) conds.push(eq(questions.status, qy.status))
      if (qy.section) conds.push(eq(sections.code, qy.section))
      if (qy.difficulty) conds.push(eq(questions.difficulty, qy.difficulty))
      if (qy.departmentId) conds.push(eq(questions.departmentId, qy.departmentId))
      if (qy.authorId) conds.push(eq(questions.authorId, qy.authorId))
      if (qy.mine) conds.push(eq(questions.authorId, req.actor!.id))
      if (qy.q) conds.push(ilike(questions.stem, `%${qy.q}%`))
      const cur = decodeCursor<{ at: string; id: string }>(qy.cursor)
      if (cur)
        conds.push(
          or(
            lt(questions.updatedAt, new Date(cur.at)),
            and(eq(questions.updatedAt, new Date(cur.at)), lt(questions.id, cur.id)),
          ),
        )
      const rows = await listQuery()
        .where(and(...conds))
        .orderBy(desc(questions.updatedAt), desc(questions.id))
        .limit(qy.limit + 1)
      const page = rows.slice(0, qy.limit)
      const last = page.at(-1)
      const [{ total } = { total: 0 }] = await ctx.db
        .select({ total: sql<number>`count(*)::int` })
        .from(questions)
        .innerJoin(sections, eq(sections.id, questions.sectionId))
        .innerJoin(departments, eq(departments.id, questions.departmentId))
        .where(and(...conds.slice(0, cur ? -1 : undefined)))
      return ok(await toStaff(ctx.db, page, req.actor!, ctx.storage), {
        total,
        nextCursor:
          rows.length > qy.limit && last ? encodeCursor({ at: last.q.updatedAt.toISOString(), id: last.q.id }) : null,
      })
    },
  )

  app.post(
    '/questions',
    { onRequest: app.guard('question.write'), schema: { body: questionBody } },
    async (req, reply) => {
      const b = req.body
      assertCan(req.actor, 'question.write', await departmentResource(ctx.db, b.departmentId))
      const q = await ctx.db.transaction(async (tx) => {
        const q = await insertQuestion(tx, {
          ...b,
          imageKey: b.imageKey,
          sectionId: await sectionId(tx, b.sectionCode),
          authorId: req.actor!.id,
          options: b.options.map((o) => o.text),
        })
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'question.create',
          entity: 'question',
          entityId: q.id,
          ip: req.ip,
        })
        return q
      })
      const [staff] = await toStaff(ctx.db, [await loadQuestion(ctx.db, q.id)], req.actor!, ctx.storage)
      void embedQuestion(ctx, q.id).catch(() => undefined)
      return reply.status(201).send(ok(staff))
    },
  )

  // R-017 — question image upload: presigned PUT (PNG/JPEG/WebP ≤ 1 MB). The key is then saved on the question.
  app.post(
    '/questions/uploads/presign',
    {
      onRequest: app.guard('question.write'),
      schema: {
        body: z.object({
          contentType: z.enum(['image/png', 'image/jpeg', 'image/webp']),
          size: z
            .number()
            .int()
            .min(1)
            .max(1024 * 1024),
        }),
      },
    },
    async (req) => {
      const ext = req.body.contentType.split('/')[1]
      const key = `questions/${req.actor!.id}/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`
      return ok({ key, url: await ctx.storage.presignPut(key, req.body.contentType, 300) })
    },
  )

  app.get('/questions/:id', { onRequest: app.guard('question.view'), schema: { params: idParam } }, async (req) => {
    const r = await loadQuestion(ctx.db, req.params.id)
    assertCan(req.actor, 'question.view', resourceOf(r))
    const [staff] = await toStaff(ctx.db, [r], req.actor!, ctx.storage)
    const reviews = await ctx.db
      .select({
        id: questionReviews.id,
        stage: questionReviews.stage,
        decision: questionReviews.decision,
        fromStatus: questionReviews.fromStatus,
        toStatus: questionReviews.toStatus,
        comment: questionReviews.comment,
        createdAt: questionReviews.createdAt,
        reviewer: users.name,
      })
      .from(questionReviews)
      .innerJoin(users, eq(users.id, questionReviews.reviewerId))
      .where(eq(questionReviews.questionId, r.q.id))
      .orderBy(asc(questionReviews.createdAt))
    const comments = await ctx.db
      .select({
        id: questionComments.id,
        body: questionComments.body,
        resolved: questionComments.resolved,
        createdAt: questionComments.createdAt,
        author: users.name,
        authorId: questionComments.authorId,
      })
      .from(questionComments)
      .innerJoin(users, eq(users.id, questionComments.authorId))
      .where(eq(questionComments.questionId, r.q.id))
      .orderBy(asc(questionComments.createdAt))
    const res = resourceOf(r)
    const stage = stageFor(r.q.status)
    const notAuthor = r.q.authorId !== req.actor!.id || req.actor!.role === 'admin'
    return ok({
      ...staff!,
      reviews,
      comments,
      can: {
        edit: EDITABLE_STATUSES.includes(r.q.status) && (r.q.authorId === req.actor!.id || req.actor!.role === 'admin'),
        submit:
          EDITABLE_STATUSES.includes(r.q.status) && (r.q.authorId === req.actor!.id || req.actor!.role === 'admin'),
        review:
          notAuthor &&
          ((stage === 'dept' && authorize(req.actor!, 'question.review_dept', res)) ||
            (stage === 'dean' && authorize(req.actor!, 'question.approve_final', res))),
        newVersion: r.q.status === 'approved' && authorize(req.actor!, 'question.write', res),
        retire: r.q.status === 'approved' && authorize(req.actor!, 'question.approve_final', res),
      },
    })
  })

  app.patch(
    '/questions/:id',
    { onRequest: app.guard('question.write'), schema: { params: idParam, body: questionPatch } },
    async (req) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      if (r.q.authorId !== req.actor!.id && req.actor!.role !== 'admin')
        throw forbidden('Only the author can edit this question')
      if (!EDITABLE_STATUSES.includes(r.q.status))
        throw new AppError('INVALID_TRANSITION', 'Only drafts and questions with requested changes can be edited')
      const b = req.body
      if (b.options && new Set(b.options.map((o) => o.text.toLowerCase())).size !== 4)
        throw new AppError('VALIDATION_FAILED', 'Options must be unique', { field: 'options' })
      await ctx.db.transaction(async (tx) => {
        await tx
          .update(questions)
          .set({
            ...(b.stem ? { stem: b.stem } : {}),
            ...(b.difficulty ? { difficulty: b.difficulty } : {}),
            ...(b.explanation !== undefined ? { explanation: b.explanation } : {}),
            ...(b.tags ? { tags: b.tags } : {}),
            ...(b.imageKey !== undefined ? { imageKey: b.imageKey } : {}),
            ...(b.sectionCode ? { sectionId: await sectionId(tx, b.sectionCode) } : {}),
          })
          .where(eq(questions.id, r.q.id))
        if (b.options || b.correctIndex !== undefined) {
          const current = await tx
            .select()
            .from(questionOptions)
            .where(eq(questionOptions.questionId, r.q.id))
            .orderBy(asc(questionOptions.label))
          const texts = b.options?.map((o) => o.text) ?? current.map((c) => c.text)
          const correct = b.correctIndex ?? current.findIndex((c) => c.isCorrect)
          for (const [i, o] of current.entries())
            await tx
              .update(questionOptions)
              .set({ text: texts[i]!, isCorrect: i === correct })
              .where(eq(questionOptions.id, o.id))
        }
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'question.update',
          entity: 'question',
          entityId: r.q.id,
          diff: { fields: Object.keys(b) },
          ip: req.ip,
        })
      })
      const [staff] = await toStaff(ctx.db, [await loadQuestion(ctx.db, r.q.id)], req.actor!, ctx.storage)
      void embedQuestion(ctx, r.q.id).catch(() => undefined)
      return ok(staff)
    },
  )

  app.delete('/questions/:id', { onRequest: app.guard('question.write'), schema: { params: idParam } }, async (req) => {
    const r = await loadQuestion(ctx.db, req.params.id)
    if (r.q.authorId !== req.actor!.id && req.actor!.role !== 'admin') throw forbidden()
    const [used] = await ctx.db
      .select({ n: sql<number>`count(*)::int` })
      .from(sessionAnswers)
      .where(eq(sessionAnswers.questionId, r.q.id))
    if (r.q.servedCount > 0 || (used?.n ?? 0) > 0)
      throw new AppError('QUESTION_IN_USE', 'This question has been served; retire it instead')
    if (!['draft', 'changes_requested', 'rejected'].includes(r.q.status))
      throw new AppError('INVALID_TRANSITION', 'Only unsubmitted questions can be deleted')
    await ctx.db.transaction(async (tx) => {
      await tx.delete(questions).where(eq(questions.id, r.q.id))
      await writeAudit(tx, {
        actorId: req.actor!.id,
        action: 'question.delete',
        entity: 'question',
        entityId: r.q.id,
        ip: req.ip,
      })
    })
    return ok({ ok: true })
  })

  app.post(
    '/questions/:id/submit',
    { onRequest: app.guard('question.write'), schema: { params: idParam } },
    async (req) => ok(await transition(ctx, req.actor!, req.params.id, 'submit', '', req.ip)),
  )

  app.post(
    '/questions/:id/review',
    { onRequest: app.requireStaff, schema: { params: idParam, body: reviewBody } },
    async (req) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      const stage = stageFor(r.q.status)
      if (!stage) throw new AppError('INVALID_TRANSITION', 'This question is not awaiting review')
      if (req.body.decision !== 'approve' && req.body.comment.length < 3)
        throw new AppError('VALIDATION_FAILED', 'Add a comment explaining the decision', { field: 'comment' })
      return ok(
        await transition(ctx, req.actor!, r.q.id, reviewAction(stage, req.body.decision), req.body.comment, req.ip),
      )
    },
  )

  app.post(
    '/questions/:id/retire',
    { onRequest: app.guard('question.approve_final'), schema: { params: idParam } },
    async (req) => ok(await transition(ctx, req.actor!, req.params.id, 'retire', '', req.ip)),
  )

  // F-QB-04 — editing an approved question creates a new draft version.
  app.post(
    '/questions/:id/new-version',
    { onRequest: app.guard('question.write'), schema: { params: idParam } },
    async (req, reply) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      if (r.q.status !== 'approved')
        throw new AppError('INVALID_TRANSITION', 'Only approved questions get new versions')
      assertCan(req.actor, 'question.write', resourceOf(r))
      const opts = await ctx.db
        .select()
        .from(questionOptions)
        .where(eq(questionOptions.questionId, r.q.id))
        .orderBy(asc(questionOptions.label))
      const q = await ctx.db.transaction(async (tx) => {
        const q = await insertQuestion(tx, {
          sectionId: r.q.sectionId,
          departmentId: r.q.departmentId,
          authorId: req.actor!.id,
          stem: r.q.stem,
          options: opts.map((o) => o.text),
          correctIndex: opts.findIndex((o) => o.isCorrect),
          difficulty: r.q.difficulty,
          explanation: r.q.explanation,
          tags: r.q.tags,
          imageKey: r.q.imageKey,
          version: r.q.version + 1,
          parentId: r.q.id,
        })
        await writeAudit(tx, {
          actorId: req.actor!.id,
          action: 'question.new_version',
          entity: 'question',
          entityId: q.id,
          diff: { parentId: r.q.id },
          ip: req.ip,
        })
        return q
      })
      return reply.status(201).send(ok({ id: q.id }))
    },
  )

  app.post(
    '/questions/:id/comments',
    { onRequest: app.requireStaff, schema: { params: idParam, body: commentBody } },
    async (req, reply) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      assertCan(req.actor, 'question.view', resourceOf(r))
      const [c] = await ctx.db
        .insert(questionComments)
        .values({ questionId: r.q.id, authorId: req.actor!.id, body: req.body.body })
        .returning()
      return reply.status(201).send(ok(c))
    },
  )
  app.patch(
    '/questions/:id/comments/:commentId',
    {
      onRequest: app.requireStaff,
      schema: { params: idParam.extend({ commentId: z.uuid() }), body: z.object({ resolved: z.boolean() }) },
    },
    async (req) => {
      const r = await loadQuestion(ctx.db, req.params.id)
      assertCan(req.actor, 'question.view', resourceOf(r))
      await ctx.db
        .update(questionComments)
        .set({ resolved: req.body.resolved })
        .where(and(eq(questionComments.id, req.params.commentId), eq(questionComments.questionId, r.q.id)))
      return ok({ ok: true })
    },
  )

  // F-QB-08
  app.get(
    '/review-queue',
    {
      onRequest: app.requireStaff,
      schema: {
        querystring: z.object({
          section: z.enum(SECTION_CODES).optional(),
          difficulty: z.enum(DIFFICULTIES).optional(),
          departmentId: z.uuid().optional(),
        }),
      },
    },
    async (req) => {
      const a = req.actor!
      const parts: SQL[] = []
      if (authorize(a, 'question.review_dept'))
        parts.push(and(eq(questions.status, 'submitted'), scopeWhere(a, 'question.review_dept'))!)
      if (authorize(a, 'question.approve_final'))
        parts.push(and(eq(questions.status, 'dept_approved'), scopeWhere(a, 'question.approve_final'))!)
      if (parts.length === 0) throw forbidden()
      const conds: Array<SQL | undefined> = [or(...parts)]
      if (a.role !== 'admin') conds.push(sql`${questions.authorId} <> ${a.id}`)
      if (req.query.section) conds.push(eq(sections.code, req.query.section))
      if (req.query.difficulty) conds.push(eq(questions.difficulty, req.query.difficulty))
      if (req.query.departmentId) conds.push(eq(questions.departmentId, req.query.departmentId))
      const rows = await listQuery()
        .where(and(...conds))
        .orderBy(asc(questions.updatedAt))
        .limit(200)
      return ok(await toStaff(ctx.db, rows, a))
    },
  )

  app.post(
    '/review-queue/bulk',
    {
      onRequest: app.requireStaff,
      schema: {
        body: z.object({
          ids: z.array(z.uuid()).min(1).max(100),
          decision: reviewBody.shape.decision,
          comment: z.string().max(2000).default(''),
        }),
      },
    },
    async (req) => {
      const out: Array<{ id: string; ok: boolean; error?: string }> = []
      for (const id of req.body.ids) {
        try {
          const r = await loadQuestion(ctx.db, id)
          const stage = stageFor(r.q.status)
          if (!stage) throw new AppError('INVALID_TRANSITION', 'Not awaiting review')
          await transition(ctx, req.actor!, id, reviewAction(stage, req.body.decision), req.body.comment, req.ip)
          out.push({ id, ok: true })
        } catch (e) {
          out.push({ id, ok: false, error: (e as Error).message })
        }
      }
      return ok(out)
    },
  )

  // F-QB-06 — CSV import with dry-run (max 5 MB / 2,000 rows), imported as draft.
  app.addContentTypeParser('text/csv', { parseAs: 'string', bodyLimit: 5 * 1024 * 1024 }, (_req, body, done) =>
    done(null, body),
  )
  app.post(
    '/questions/import',
    {
      onRequest: app.guard('question.write'),
      schema: { querystring: z.object({ dryRun: qsBool.default(true), departmentId: z.uuid().optional() }) },
      config: { rateLimit: { max: 20, timeWindow: '1 hour' } },
    },
    async (req) => {
      if (typeof req.body !== 'string')
        throw new AppError('VALIDATION_FAILED', 'Send the CSV with Content-Type: text/csv')
      let records: Array<Record<string, string>>
      try {
        records = parse(req.body, {
          columns: (h: string[]) => h.map((x) => x.trim().toLowerCase()),
          skip_empty_lines: true,
          trim: true,
          bom: true,
          relax_column_count: true,
        })
      } catch (e) {
        throw new AppError('VALIDATION_FAILED', `CSV could not be parsed: ${(e as Error).message}`)
      }
      if (records.length > 2000) throw new AppError('VALIDATION_FAILED', 'At most 2,000 rows per import')
      const deps = await ctx.db.select().from(departments)
      const actorDept = req.actor!.scopes.find((s) => s.departmentId)?.departmentId
      const report: ImportReport = {
        dryRun: req.query.dryRun,
        total: records.length,
        valid: 0,
        imported: 0,
        errors: [],
      }
      const valid: Array<{ row: number; body: ReturnType<typeof questionBody.parse> }> = []
      records.forEach((rec, i) => {
        const row = i + 2
        const dep = rec.department
          ? deps.find((d) => d.code.toLowerCase() === rec.department!.toLowerCase())
          : deps.find((d) => d.id === (req.query.departmentId ?? actorDept))
        const correctLetter = (rec.correct ?? '').toLowerCase()
        const parsed = questionBody.safeParse({
          sectionCode: (rec.section ?? '').toUpperCase(),
          departmentId: dep?.id,
          stem: rec.stem,
          options: ['option_a', 'option_b', 'option_c', 'option_d'].map((k) => ({ text: rec[k] ?? '' })),
          correctIndex: 'abcd'.indexOf(correctLetter),
          difficulty: (rec.difficulty ?? '').toLowerCase(),
          explanation: rec.explanation ?? '',
          tags: (rec.tags ?? '')
            .split(';')
            .map((t) => t.trim())
            .filter(Boolean),
        })
        if (!parsed.success) {
          report.errors.push({
            row,
            message: parsed.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; '),
          })
          return
        }
        if (!authorize(req.actor!, 'question.write', { facultyId: dep!.facultyId, departmentId: dep!.id })) {
          report.errors.push({ row, message: 'department: outside your scope' })
          return
        }
        valid.push({ row, body: parsed.data })
      })
      report.valid = valid.length
      if (!req.query.dryRun && valid.length) {
        const secIds = Object.fromEntries((await ctx.db.select().from(sections)).map((s) => [s.code, s.id]))
        await ctx.db.transaction(async (tx) => {
          for (const v of valid) {
            await insertQuestion(tx, {
              ...v.body,
              sectionId: secIds[v.body.sectionCode]!,
              authorId: req.actor!.id,
              options: v.body.options.map((o) => o.text),
              tags: [...v.body.tags, 'imported'],
            })
          }
          await writeAudit(tx, {
            actorId: req.actor!.id,
            action: 'question.import',
            entity: 'question',
            diff: { count: valid.length },
            ip: req.ip,
          })
        })
        report.imported = valid.length
      }
      return ok(report)
    },
  )

  // F-QB-09 — approved counts per section × difficulty.
  app.get('/questions/bank-health', { onRequest: app.guard('question.view') }, async (req) => {
    const rows = await ctx.db
      .select({
        section: sections.code,
        difficulty: questions.difficulty,
        status: questions.status,
        n: sql<number>`count(*)::int`,
      })
      .from(questions)
      .innerJoin(sections, eq(sections.id, questions.sectionId))
      .innerJoin(departments, eq(departments.id, questions.departmentId))
      .where(scopeWhere(req.actor!, 'question.view'))
      .groupBy(sections.code, questions.difficulty, questions.status)
    return ok(rows)
  })

  void notFound
}
export default routes

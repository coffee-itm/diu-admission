import {
  and,
  asc,
  departments,
  eq,
  inArray,
  questionComments,
  questionOptions,
  questionReviews,
  questions,
  sections,
  users,
  type DbOrTx,
} from '@diu/db'
import {
  authorize,
  EDITABLE_STATUSES,
  nextQuestionStatus,
  reviewAction,
  stageFor,
  type Actor,
  type QuestionAction,
  type QuestionStatus,
} from '@diu/domain'
import type { StaffQuestion } from '@diu/schemas'
import type { Ctx } from '../../core/context'
import type { Storage } from '../../core/storage'
import { writeAudit } from '../../core/audit'
import { AppError, forbidden, notFound } from '../../lib/errors'

export async function loadQuestion(db: DbOrTx, id: string) {
  const [row] = await db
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
    .where(eq(questions.id, id))
  if (!row) throw notFound('Question')
  return row
}

export type LoadedQuestion = Awaited<ReturnType<typeof loadQuestion>>

export const resourceOf = (r: LoadedQuestion) => ({
  facultyId: r.facultyId,
  departmentId: r.q.departmentId,
  authorId: r.q.authorId,
})

export async function toStaff(
  db: DbOrTx,
  rows: LoadedQuestion[],
  actor: Actor,
  storage?: Storage,
): Promise<StaffQuestion[]> {
  const ids = rows.map((r) => r.q.id)
  const opts = ids.length
    ? await db
        .select()
        .from(questionOptions)
        .where(inArray(questionOptions.questionId, ids))
        .orderBy(asc(questionOptions.label))
    : []
  const urls = new Map<string, string>()
  if (storage?.enabled)
    for (const r of rows) if (r.q.imageKey) urls.set(r.q.id, await storage.presignGet(r.q.imageKey, 900))
  return rows.map((r) => {
    const canKey = authorize(actor, 'question.view_key', resourceOf(r))
    return {
      id: r.q.id,
      sectionCode: r.sectionCode,
      departmentId: r.q.departmentId,
      departmentName: r.departmentName,
      authorId: r.q.authorId,
      authorName: r.authorName,
      status: r.q.status,
      stem: r.q.stem,
      difficulty: r.q.difficulty,
      explanation: canKey ? r.q.explanation : '',
      tags: r.q.tags,
      version: r.q.version,
      parentId: r.q.parentId,
      servedCount: r.q.servedCount,
      imageKey: r.q.imageKey,
      imageUrl: urls.get(r.q.id) ?? null,
      options: opts
        .filter((o) => o.questionId === r.q.id)
        .map((o) => ({ id: o.id, label: o.label, text: o.text, isCorrect: canKey && o.isCorrect })),
      createdAt: r.q.createdAt.toISOString(),
      updatedAt: r.q.updatedAt.toISOString(),
    }
  })
}

export async function sectionId(db: DbOrTx, code: string) {
  const [s] = await db.select({ id: sections.id }).from(sections).where(eq(sections.code, code))
  if (!s) throw new AppError('VALIDATION_FAILED', `Unknown section ${code}`)
  return s.id
}

export async function departmentResource(db: DbOrTx, departmentId: string) {
  const [d] = await db.select().from(departments).where(eq(departments.id, departmentId))
  if (!d) throw new AppError('VALIDATION_FAILED', 'Unknown department', { field: 'departmentId' })
  return { facultyId: d.facultyId, departmentId: d.id }
}

export async function insertQuestion(
  tx: DbOrTx,
  input: {
    sectionId: string
    departmentId: string
    authorId: string
    stem: string
    options: string[]
    correctIndex: number
    difficulty: 'easy' | 'medium' | 'hard'
    explanation: string
    tags: string[]
    version?: number
    parentId?: string | null
    imageKey?: string | null
  },
) {
  const [q] = await tx
    .insert(questions)
    .values({
      sectionId: input.sectionId,
      departmentId: input.departmentId,
      authorId: input.authorId,
      stem: input.stem,
      difficulty: input.difficulty,
      explanation: input.explanation,
      tags: input.tags,
      version: input.version ?? 1,
      parentId: input.parentId ?? null,
      imageKey: input.imageKey ?? null,
    })
    .returning()
  await tx.insert(questionOptions).values(
    input.options.map((text, i) => ({
      questionId: q!.id,
      label: 'abcd'[i]!,
      text,
      isCorrect: i === input.correctIndex,
    })),
  )
  return q!
}

/**
 * Applies a workflow transition with role + scope checks (F-QB-02/03). Reviewers can't review their own question
 * (Admin excepted). Every transition stores actor, time and comment.
 */
export async function transition(
  ctx: Ctx,
  actor: Actor,
  id: string,
  action: QuestionAction,
  comment: string,
  ip: string,
) {
  return ctx.db.transaction(async (tx) => {
    const r = await loadQuestion(tx, id)
    const res = resourceOf(r)
    const from = r.q.status as QuestionStatus
    const to = nextQuestionStatus(from, action)
    if (!to)
      throw new AppError(
        'INVALID_TRANSITION',
        `Cannot ${action.replace('_', ' ')} a question that is ${from.replace('_', ' ')}`,
      )

    if (action === 'submit') {
      if (r.q.authorId !== actor.id && actor.role !== 'admin')
        throw forbidden('Only the author can submit this question')
    } else if (action === 'retire') {
      if (!authorize(actor, 'question.approve_final', res)) throw forbidden()
    } else {
      const stage = stageFor(from)
      const needed = stage === 'dept' ? 'question.review_dept' : 'question.approve_final'
      if (!authorize(actor, needed, res)) throw forbidden()
      if (r.q.authorId === actor.id && actor.role !== 'admin') throw forbidden('You cannot review your own question')
    }

    await tx.update(questions).set({ status: to }).where(eq(questions.id, id))
    const stage =
      action === 'submit' ? 'author' : action === 'retire' ? 'dean' : action.startsWith('dept') ? 'dept' : 'dean'
    const decision =
      action === 'submit'
        ? 'submit'
        : action === 'retire'
          ? 'retire'
          : action.endsWith('approve')
            ? 'approve'
            : action.endsWith('reject')
              ? 'reject'
              : 'changes_requested'
    await tx
      .insert(questionReviews)
      .values({ questionId: id, stage, reviewerId: actor.id, decision, fromStatus: from, toStatus: to, comment })
    // F-QB-04: when a new version is approved, the previous approved version retires.
    if (to === 'approved' && r.q.parentId) {
      await tx
        .update(questions)
        .set({ status: 'retired' })
        .where(and(eq(questions.id, r.q.parentId), eq(questions.status, 'approved')))
    }
    await writeAudit(tx, {
      actorId: actor.id,
      action: `question.${action}`,
      entity: 'question',
      entityId: id,
      diff: { from, to, comment },
      ip,
    })
    return { id, from, to }
  })
}

export { reviewAction, stageFor, EDITABLE_STATUSES, questionComments }

import { z } from 'zod'
import { DIFFICULTIES, QUESTION_STATUSES, SECTION_CODES } from '@diu/domain'
import { qsBool, uuid } from './common'

export const optionInput = z.object({ text: z.string().trim().min(1).max(500) })

export const questionBody = z
  .object({
    sectionCode: z.enum(SECTION_CODES),
    departmentId: uuid,
    stem: z.string().trim().min(5).max(2000),
    options: z.array(optionInput).length(4),
    correctIndex: z.number().int().min(0).max(3),
    difficulty: z.enum(DIFFICULTIES),
    explanation: z.string().trim().max(2000).default(''),
    tags: z.array(z.string().trim().min(1).max(40)).max(10).default([]),
    imageKey: z.string().max(300).nullable().default(null),
  })
  .refine((q) => new Set(q.options.map((o) => o.text.toLowerCase())).size === 4, {
    message: 'Options must be unique',
    path: ['options'],
  })
export type QuestionBody = z.input<typeof questionBody>

export const questionPatch = z.object({
  sectionCode: z.enum(SECTION_CODES).optional(),
  stem: z.string().trim().min(5).max(2000).optional(),
  options: z.array(optionInput).length(4).optional(),
  correctIndex: z.number().int().min(0).max(3).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  explanation: z.string().trim().max(2000).optional(),
  tags: z.array(z.string().trim().min(1).max(40)).max(10).optional(),
  imageKey: z.string().max(300).nullable().optional(),
})

export const reviewBody = z.object({
  decision: z.enum(['approve', 'changes_requested', 'reject']),
  comment: z.string().trim().max(2000).default(''),
})
export const commentBody = z.object({ body: z.string().trim().min(1).max(2000) })

export const questionListQuery = z.object({
  status: z.enum(QUESTION_STATUSES).optional(),
  section: z.enum(SECTION_CODES).optional(),
  difficulty: z.enum(DIFFICULTIES).optional(),
  departmentId: uuid.optional(),
  authorId: uuid.optional(),
  q: z.string().max(200).optional(),
  mine: qsBool.optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})

/** Staff view (includes the key — only returned to actors allowed `question.view_key`). */
export const staffQuestion = z.object({
  id: uuid,
  sectionCode: z.string(),
  departmentId: uuid,
  departmentName: z.string(),
  authorId: uuid,
  authorName: z.string(),
  status: z.enum(QUESTION_STATUSES),
  stem: z.string(),
  difficulty: z.enum(DIFFICULTIES),
  explanation: z.string(),
  tags: z.array(z.string()),
  version: z.number(),
  parentId: uuid.nullable(),
  servedCount: z.number(),
  imageKey: z.string().nullable(),
  imageUrl: z.string().nullable(),
  options: z.array(z.object({ id: uuid, label: z.string(), text: z.string(), isCorrect: z.boolean() })),
  createdAt: z.string(),
  updatedAt: z.string(),
})
export type StaffQuestion = z.infer<typeof staffQuestion>

export const importReport = z.object({
  dryRun: z.boolean(),
  total: z.number(),
  valid: z.number(),
  imported: z.number(),
  errors: z.array(z.object({ row: z.number(), message: z.string() })),
})
export type ImportReport = z.infer<typeof importReport>

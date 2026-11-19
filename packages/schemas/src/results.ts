import { z } from 'zod'
import { uuid } from './common'

export const resultsQuery = z.object({
  exam: uuid,
  program: uuid.optional(),
  eligibility: z.enum(['ELIGIBLE', 'CONDITIONALLY_ELIGIBLE', 'NOT_ELIGIBLE']).optional(),
  q: z.string().max(100).optional(),
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
})

export const resultRow = z.object({
  id: uuid,
  sessionId: uuid,
  candidateId: uuid,
  candidateName: z.string(),
  candidateEmail: z.string(),
  programId: uuid,
  programCode: z.string(),
  totalScore: z.number(),
  totalQuestions: z.number(),
  percentage: z.number(),
  eligibility: z.string(),
  failedSections: z.array(z.string()),
  timeTakenSec: z.number(),
  submittedAt: z.string().nullable(),
  status: z.enum(['withheld', 'released']),
  disqualified: z.boolean(),
  integrityStatus: z.string(),
  riskLevel: z.string().nullable(),
  rank: z.number().optional(),
})
export type ResultRow = z.infer<typeof resultRow>

export const integrityReviewBody = z.object({
  decision: z.enum(['cleared', 'suspicious', 'disqualified']),
  note: z.string().trim().min(3).max(2000),
})

export const liveExtendBody = z.object({
  minutes: z.number().int().min(1).max(120),
  reason: z.string().trim().min(3).max(500),
})
export const liveWarnBody = z.object({ message: z.string().trim().min(3).max(300) })
export const liveTerminateBody = z.object({ reason: z.string().trim().min(3).max(500) })
export const liveAllowReconnectBody = z.object({ reason: z.string().trim().min(3).max(500) })

export const analyticsQuery = z.object({
  exam: uuid,
  facultyId: uuid.optional(),
  departmentId: uuid.optional(),
  programId: uuid.optional(),
})

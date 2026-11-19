import { z } from 'zod'
import { uuid } from './common'

export const registerExamBody = z.object({ slotId: uuid })

export const candidateExam = z.object({
  id: uuid,
  title: z.string(),
  status: z.string(),
  regStartAt: z.string(),
  regEndAt: z.string(),
  durationMin: z.number(),
  totalQuestions: z.number(),
  securityProfile: z.enum(['LAB', 'REMOTE']),
  webcamRequired: z.boolean(),
  releaseAt: z.string().nullable(),
  slots: z.array(
    z.object({ id: uuid, startAt: z.string(), endAt: z.string(), location: z.string().nullable(), full: z.boolean() }),
  ),
  registration: z.object({ id: uuid, slotId: uuid, status: z.string(), seat: z.string().nullable() }).nullable(),
  session: z
    .object({ id: uuid, status: z.string(), deadlineAt: z.string(), submittedAt: z.string().nullable() })
    .nullable(),
  resultAvailable: z.boolean(),
})
export type CandidateExam = z.infer<typeof candidateExam>

export const candidateResult = z.object({
  examId: uuid,
  examTitle: z.string(),
  releasedAt: z.string(),
  disqualified: z.boolean(),
  notice: z.string().nullable(),
  totalScore: z.number().nullable(),
  totalQuestions: z.number().nullable(),
  percentage: z.number().nullable(),
  eligibility: z.enum(['ELIGIBLE', 'CONDITIONALLY_ELIGIBLE', 'NOT_ELIGIBLE']).nullable(),
  sections: z.array(
    z.object({
      code: z.string(),
      name: z.string(),
      correct: z.number(),
      total: z.number(),
      percent: z.number(),
      failed: z.boolean(),
    }),
  ),
})
export type CandidateResult = z.infer<typeof candidateResult>

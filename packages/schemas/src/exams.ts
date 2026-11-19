import { z } from 'zod'
import { DIFFICULTIES, EXAM_STATUSES, SECTION_CODES, SECURITY_PROFILES } from '@diu/domain'
import { isoDate, patchOf, uuid } from './common'

const mix = z.object({
  easy: z.number().int().min(0).default(0),
  medium: z.number().int().min(0).default(0),
  hard: z.number().int().min(0).default(0),
})

export const examSection = z
  .object({ sectionCode: z.enum(SECTION_CODES), count: z.number().int().min(1).max(100), difficultyMix: mix })
  .refine((s) => s.difficultyMix.easy + s.difficultyMix.medium + s.difficultyMix.hard === s.count, {
    message: 'Difficulty mix must add up to the question count',
    path: ['difficultyMix'],
  })

export const thresholds = z.object({
  overallMinPercent: z.number().min(0).max(100),
  sectionMinPercent: z.number().min(0).max(100),
  conditionalMinPercent: z.number().min(0).max(100),
  maxFailedSectionsForConditional: z.number().int().min(0).max(10),
  negativeMarkingFactor: z.number().min(0).max(1).default(0),
  pointsPerCorrect: z.number().min(0.5).max(10).default(1),
})

export const violationPolicySchema = z.object({
  warnAfter: z.number().int().min(0).max(10),
  limits: z.record(z.string(), z.number().int().min(0).max(100)),
  weights: z.object({
    minor: z.number().min(0),
    major: z.number().min(0),
    severe: z.number().min(0),
    critical: z.number().min(0),
  }),
  terminateAtScore: z.number().min(1).max(1000),
  onLimit: z.enum(['terminate', 'flag']),
  afterTerminate: z.enum(['disqualify_pending_review', 'disqualify', 'none']),
  focusLostGraceMs: z.number().int().min(0).max(10_000),
})

export const examBody = z.object({
  title: z.string().trim().min(3).max(200),
  regStartAt: isoDate,
  regEndAt: isoDate,
  durationMin: z.number().int().min(5).max(300),
  sections: z.array(examSection).min(1).max(10),
  thresholds: thresholds.partial().default({}),
  programOverrides: z.record(z.string(), thresholds.partial()).default({}),
  securityProfile: z.enum(SECURITY_PROFILES).default('REMOTE'),
  violationPolicy: violationPolicySchema.partial().default({}),
  reconnectLimitSec: z.number().int().min(10).max(3600).default(120),
  maxTotalOfflineSec: z.number().int().min(10).max(36_000).nullable().default(null),
  webcamRequired: z.boolean().default(false),
  releaseAt: isoDate.nullable().default(null),
  sebConfigKey: z.string().min(16).max(128).optional(),
  renderMode: z.enum(['text', 'image']).default('text'),
  ipAllowlist: z
    .array(z.string().regex(/^[0-9a-fA-F:.]+(\/\d{1,3})?$/, 'CIDR like 10.20.0.0/16'))
    .max(50)
    .default([]),
})
export type ExamBody = z.input<typeof examBody>
export const examPatch = patchOf(examBody)

export const slotBody = z.object({
  startAt: isoDate,
  endAt: isoDate,
  capacity: z.number().int().min(1).max(100_000),
  location: z.string().trim().max(200).nullable().default(null),
})

export const examRow = z.object({
  id: uuid,
  title: z.string(),
  status: z.enum(EXAM_STATUSES),
  regStartAt: z.string(),
  regEndAt: z.string(),
  durationMin: z.number(),
  sections: z.array(
    z.object({ sectionCode: z.string(), count: z.number(), difficultyMix: z.record(z.enum(DIFFICULTIES), z.number()) }),
  ),
  thresholds: z.record(z.string(), z.number()),
  programOverrides: z.record(z.string(), z.record(z.string(), z.number())),
  securityProfile: z.enum(SECURITY_PROFILES),
  violationPolicy: z.record(z.string(), z.unknown()),
  reconnectLimitSec: z.number(),
  maxTotalOfflineSec: z.number().nullable(),
  webcamRequired: z.boolean(),
  releaseAt: z.string().nullable(),
  releasedAt: z.string().nullable(),
  locked: z.boolean(),
  hasSebKey: z.boolean(),
  renderMode: z.enum(['text', 'image']),
  ipAllowlist: z.array(z.string()),
  slots: z.array(
    z.object({
      id: uuid,
      startAt: z.string(),
      endAt: z.string(),
      capacity: z.number(),
      location: z.string().nullable(),
      registered: z.number(),
    }),
  ),
  createdAt: z.string(),
})
export type ExamRow = z.infer<typeof examRow>

export const preflightReport = z.object({
  ok: z.boolean(),
  checks: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      ok: z.boolean(),
      level: z.enum(['error', 'warning', 'info']),
      detail: z.string(),
    }),
  ),
  coverage: z.array(
    z.object({
      section: z.string(),
      difficulty: z.string(),
      need: z.number(),
      have: z.number(),
      target: z.number(),
      ok: z.boolean(),
      healthy: z.boolean(),
    }),
  ),
})
export type PreflightReport = z.infer<typeof preflightReport>

export const releaseBody = z.object({ releaseAt: isoDate, includeSummary: z.boolean().default(false) })

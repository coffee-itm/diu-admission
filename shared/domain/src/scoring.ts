import { SECTION_CODES, type Eligibility } from './constants'

/** Exam thresholds (F-EX-02). Percent values, compared unrounded. */
export interface Thresholds {
  overallMinPercent: number
  sectionMinPercent: number
  conditionalMinPercent: number
  maxFailedSectionsForConditional: number
  /** Points subtracted per wrong answer; each section is floored at 0. 0 = no negative marking. */
  negativeMarkingFactor: number
  pointsPerCorrect: number
}

export const DEFAULT_THRESHOLDS: Thresholds = {
  overallMinPercent: 50,
  sectionMinPercent: 40,
  conditionalMinPercent: 40,
  maxFailedSectionsForConditional: 2,
  negativeMarkingFactor: 0,
  pointsPerCorrect: 1,
}

export function resolveThresholds(...layers: Array<Partial<Thresholds> | null | undefined>): Thresholds {
  return Object.assign({}, DEFAULT_THRESHOLDS, ...layers.filter(Boolean))
}

export interface ScoringQuestion {
  id: string
  section: string
  correctOptionId: string
  optionIds: readonly string[]
}

export interface SectionScore {
  correct: number
  wrong: number
  total: number
  score: number
  percent: number
}

export interface ScoreResult {
  sectionScores: Record<string, SectionScore>
  totalScore: number
  totalCorrect: number
  totalQuestions: number
  /** Unrounded overall percentage, used for every comparison. */
  rawPercentage: number
  /** Stored value, 2 dp. */
  percentage: number
  eligibility: Eligibility
  failedSections: string[]
  answeredCount: number
  timeTakenSec: number
}

const round2 = (n: number) => Math.round(n * 100) / 100

/**
 * Pure scoring (F-RS-01, §11.6). Only answers that are a valid option of a question in the paper count.
 * Section % = section score ÷ served-in-section; overall % = total score ÷ total served.
 */
export function calculateScore(input: {
  answers: Readonly<Record<string, string | null | undefined>>
  questions: readonly ScoringQuestion[]
  thresholds?: Partial<Thresholds>
  timeTakenSec?: number
}): ScoreResult {
  const t = resolveThresholds(input.thresholds)
  const sections = new Map<string, { correct: number; wrong: number; total: number }>()
  let answeredCount = 0

  for (const q of input.questions) {
    const s = sections.get(q.section) ?? { correct: 0, wrong: 0, total: 0 }
    s.total++
    const given = input.answers[q.id]
    if (given && q.optionIds.includes(given)) {
      answeredCount++
      if (given === q.correctOptionId) s.correct++
      else s.wrong++
    }
    sections.set(q.section, s)
  }

  const order = [
    ...SECTION_CODES.filter((c) => sections.has(c)),
    ...[...sections.keys()].filter((k) => !(SECTION_CODES as readonly string[]).includes(k)),
  ]
  const sectionScores: Record<string, SectionScore> = {}
  const failedSections: string[] = []
  let totalScore = 0
  let totalCorrect = 0

  for (const code of order) {
    const s = sections.get(code)!
    const score = Math.max(0, s.correct * t.pointsPerCorrect - s.wrong * t.negativeMarkingFactor)
    const max = s.total * t.pointsPerCorrect
    const pct = max > 0 ? (score / max) * 100 : 0
    sectionScores[code] = { correct: s.correct, wrong: s.wrong, total: s.total, score, percent: round2(pct) }
    if (pct < t.sectionMinPercent) failedSections.push(code)
    totalScore += score
    totalCorrect += s.correct
  }

  const totalQuestions = input.questions.length
  const maxTotal = totalQuestions * t.pointsPerCorrect
  const rawPercentage = maxTotal > 0 ? (totalScore / maxTotal) * 100 : 0

  let eligibility: Eligibility
  if (rawPercentage >= t.overallMinPercent && failedSections.length === 0) eligibility = 'ELIGIBLE'
  else if (rawPercentage >= t.conditionalMinPercent && failedSections.length <= t.maxFailedSectionsForConditional)
    eligibility = 'CONDITIONALLY_ELIGIBLE'
  else eligibility = 'NOT_ELIGIBLE'

  return {
    sectionScores,
    totalScore,
    totalCorrect,
    totalQuestions,
    rawPercentage,
    percentage: round2(rawPercentage),
    eligibility,
    failedSections,
    answeredCount,
    timeTakenSec: input.timeTakenSec ?? 0,
  }
}

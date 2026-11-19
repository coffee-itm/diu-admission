import { describe, expect, it } from 'vitest'
import { calculateScore, resolveThresholds, type ScoringQuestion, type Thresholds } from './scoring'

// Ported from v1 packages/shared/scoring.test.js (boundary table S1–S14). Threshold keys renamed to the current contract;
// stored percentages are now 2 dp (S11), comparisons stay unrounded.
const SECTIONS = ['MATH', 'LOGIC', 'IT', 'ENGLISH', 'BUSINESS']

function makeQuestions(counts: Record<string, number>): ScoringQuestion[] {
  const out: ScoringQuestion[] = []
  for (const [section, n] of Object.entries(counts)) {
    for (let i = 1; i <= n; i++)
      out.push({ id: `q_${section}_${i}`, section, correctOptionId: 'b', optionIds: ['a', 'b', 'c', 'd'] })
  }
  return out
}

function makeAnswers(
  questions: ScoringQuestion[],
  correct: Record<string, number>,
  wrong: Record<string, number> = {},
) {
  const answers: Record<string, string> = {}
  const seen: Record<string, number> = {}
  for (const q of questions) {
    seen[q.section] = (seen[q.section] ?? 0) + 1
    const n = seen[q.section]!
    const c = correct[q.section] ?? 0
    if (n <= c) answers[q.id] = q.correctOptionId
    else if (n <= c + (wrong[q.section] ?? 0)) answers[q.id] = 'a'
  }
  return answers
}

function run(
  correctArr: number[],
  opts: { perSection?: number; thresholds?: Partial<Thresholds>; wrongArr?: number[] } = {},
) {
  const per = opts.perSection ?? 10
  const questions = makeQuestions(Object.fromEntries(SECTIONS.map((s) => [s, per])))
  const correct = Object.fromEntries(SECTIONS.map((s, i) => [s, correctArr[i] ?? 0]))
  const wrong = Object.fromEntries(SECTIONS.map((s, i) => [s, opts.wrongArr?.[i] ?? 0]))
  return calculateScore({ answers: makeAnswers(questions, correct, wrong), questions, thresholds: opts.thresholds })
}

describe('calculateScore boundary table', () => {
  it('S1 exactly on both thresholds is ELIGIBLE', () => {
    const r = run([5, 5, 5, 5, 5])
    expect(r.percentage).toBe(50)
    expect(r.eligibility).toBe('ELIGIBLE')
    expect(r.failedSections).toEqual([])
  })
  it('S2 48% with no failed sections is CONDITIONALLY_ELIGIBLE', () => {
    const r = run([5, 5, 5, 5, 4])
    expect(r.percentage).toBe(48)
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S3 section at exactly 40% is not failed', () => {
    const r = run([4, 4, 4, 4, 4])
    expect(r.failedSections).toEqual([])
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S4 high overall with 2 failed sections is CONDITIONALLY_ELIGIBLE', () => {
    const r = run([10, 10, 10, 3, 0])
    expect(r.failedSections).toEqual(['ENGLISH', 'BUSINESS'])
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S5 3 failed sections is NOT_ELIGIBLE', () => {
    const r = run([10, 10, 3, 3, 3])
    expect(r.failedSections).toHaveLength(3)
    expect(r.eligibility).toBe('NOT_ELIGIBLE')
  })
  it('S6 both rules failing is NOT_ELIGIBLE', () => {
    const r = run([10, 9, 0, 0, 0])
    expect(r.percentage).toBe(38)
    expect(r.eligibility).toBe('NOT_ELIGIBLE')
  })
  it('S7 overall below 40% is NOT_ELIGIBLE', () => {
    const r = run([4, 4, 4, 4, 3])
    expect(r.percentage).toBe(38)
    expect(r.failedSections).toHaveLength(1)
    expect(r.eligibility).toBe('NOT_ELIGIBLE')
  })
  it('S8 one failed section blocks ELIGIBLE', () => {
    const r = run([10, 10, 10, 10, 3])
    expect(r.failedSections).toEqual(['BUSINESS'])
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S9 empty submission is NOT_ELIGIBLE with answeredCount 0', () => {
    const r = run([0, 0, 0, 0, 0])
    expect(r.percentage).toBe(0)
    expect(r.failedSections).toHaveLength(5)
    expect(r.answeredCount).toBe(0)
    expect(r.eligibility).toBe('NOT_ELIGIBLE')
  })
  it('S10 program override thresholds win', () => {
    const t = resolveThresholds({ overallMinPercent: 50 }, { overallMinPercent: 60 })
    expect(t.overallMinPercent).toBe(60)
    const r = run([5, 5, 5, 5, 5], { thresholds: t })
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S11 compares unrounded values (66.666…% < 66.67)', () => {
    const questions = makeQuestions({ MATH: 3 })
    const r = calculateScore({
      answers: makeAnswers(questions, { MATH: 2 }),
      questions,
      thresholds: { overallMinPercent: 66.67 },
    })
    expect(r.percentage).toBe(66.67)
    expect(r.eligibility).toBe('CONDITIONALLY_ELIGIBLE')
  })
  it('S12 negative marking floors each section at 0', () => {
    const r = run([5, 1, 10, 10, 10], { wrongArr: [4, 9, 0, 0, 0], thresholds: { negativeMarkingFactor: 0.25 } })
    expect(r.sectionScores.MATH!.score).toBe(4)
    expect(r.sectionScores.LOGIC!.score).toBe(0)
    expect(r.totalScore).toBe(34)
  })
  it('S13 ignores answers that are not a valid option id', () => {
    const questions = makeQuestions({ MATH: 2 })
    const r = calculateScore({ answers: { [questions[0]!.id]: 'z', [questions[1]!.id]: 'b' }, questions })
    expect(r.totalScore).toBe(1)
    expect(r.answeredCount).toBe(1)
  })
  it('S14 ignores answers for question ids not in the paper', () => {
    const questions = makeQuestions({ MATH: 2 })
    const r = calculateScore({ answers: { [questions[0]!.id]: 'b', q_unknown: 'b' }, questions })
    expect(r.totalScore).toBe(1)
    expect(r.answeredCount).toBe(1)
  })
  it('reads conditional tier from config', () => {
    expect(run([5, 5, 5, 5, 4], { thresholds: { conditionalMinPercent: 49 } }).eligibility).toBe('NOT_ELIGIBLE')
    expect(run([10, 10, 10, 3, 0], { thresholds: { maxFailedSectionsForConditional: 1 } }).eligibility).toBe(
      'NOT_ELIGIBLE',
    )
  })
  it('handles an empty paper and unknown section codes', () => {
    expect(calculateScore({ answers: {}, questions: [] }).percentage).toBe(0)
    const q: ScoringQuestion[] = [{ id: 'x', section: 'EXTRA', correctOptionId: 'a', optionIds: ['a', 'b'] }]
    const r = calculateScore({ answers: { x: 'a' }, questions: q, timeTakenSec: 12 })
    expect(Object.keys(r.sectionScores)).toEqual(['EXTRA'])
    expect(r.timeTakenSec).toBe(12)
  })
})

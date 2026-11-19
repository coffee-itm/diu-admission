import { describe, expect, it } from 'vitest'
import { bankCoverage, buildPaper, mixTotal, PaperBuildError, type BankQuestion } from './paper'
import { mathRandomInt } from './shuffle'

const bank: BankQuestion[] = []
for (const section of ['MATH', 'LOGIC']) {
  for (const difficulty of ['easy', 'medium', 'hard'] as const) {
    for (let i = 0; i < 6; i++)
      bank.push({
        id: `${section}-${difficulty}-${i}`,
        version: 1,
        sectionCode: section,
        difficulty,
        servedCount: i,
        optionIds: ['a', 'b', 'c', 'd'],
      })
  }
}

describe('buildPaper', () => {
  const spec = [
    { sectionCode: 'MATH', count: 5, difficultyMix: { easy: 2, medium: 2, hard: 1 } },
    { sectionCode: 'LOGIC', count: 3, difficultyMix: { medium: 3 } },
  ]
  it('honors per-section counts, difficulty mix and section order', () => {
    const p = buildPaper(spec, bank, mathRandomInt)
    expect(p).toHaveLength(8)
    expect(p.slice(0, 5).every((x) => x.section === 'MATH')).toBe(true)
    expect(p.slice(5).every((x) => x.section === 'LOGIC')).toBe(true)
    const math = p.slice(0, 5).map((x) => x.qid)
    expect(math.filter((id) => id.includes('easy'))).toHaveLength(2)
    expect(math.filter((id) => id.includes('hard'))).toHaveLength(1)
    expect(new Set(p.map((x) => x.qid)).size).toBe(8)
  })
  it('prefers least-exposed questions', () => {
    const p = buildPaper([{ sectionCode: 'MATH', count: 2, difficultyMix: { hard: 2 } }], bank, mathRandomInt)
    expect(p.map((x) => x.qid).sort()).toEqual(['MATH-hard-0', 'MATH-hard-1'])
  })
  it('permutes option order per question', () => {
    const p = buildPaper(spec, bank, () => 0)
    expect(p[0]!.optionOrder).toEqual(['b', 'c', 'd', 'a'])
    expect([...p[0]!.optionOrder].sort()).toEqual(['a', 'b', 'c', 'd'])
  })
  it('throws PaperBuildError when the bank is too small', () => {
    expect(() =>
      buildPaper([{ sectionCode: 'IT', count: 1, difficultyMix: { easy: 1 } }], bank, mathRandomInt),
    ).toThrow(PaperBuildError)
  })
  it('skips zero-count difficulties', () => {
    expect(buildPaper([{ sectionCode: 'MATH', count: 0, difficultyMix: { easy: 0 } }], bank, mathRandomInt)).toEqual([])
  })
})

describe('bankCoverage', () => {
  it('reports need/have/healthy', () => {
    const rows = bankCoverage([{ sectionCode: 'MATH', count: 3, difficultyMix: { easy: 2, hard: 1 } }], (_s, d) =>
      d === 'easy' ? 25 : 1,
    )
    expect(rows).toEqual([
      { section: 'MATH', difficulty: 'easy', need: 2, have: 25, target: 20, ok: true, healthy: true },
      { section: 'MATH', difficulty: 'hard', need: 1, have: 1, target: 10, ok: true, healthy: false },
    ])
    expect(mixTotal({ easy: 2, hard: 1 })).toBe(3)
    expect(mixTotal({})).toBe(0)
  })
})

import type { Difficulty } from './constants'
import { shuffle, type RandomInt } from './shuffle'

export interface PaperSectionSpec {
  sectionCode: string
  count: number
  /** Required count per difficulty; must sum to `count`. Missing keys = 0. */
  difficultyMix: Partial<Record<Difficulty, number>>
}

export interface BankQuestion {
  id: string
  version: number
  sectionCode: string
  difficulty: Difficulty
  /** Times served in this exam so far (exposure). */
  servedCount: number
  optionIds: readonly string[]
}

export interface PaperItem {
  qid: string
  version: number
  section: string
  optionOrder: string[]
}

export class PaperBuildError extends Error {
  constructor(
    message: string,
    readonly section: string,
    readonly difficulty: Difficulty,
  ) {
    super(message)
  }
}

export function mixTotal(mix: Partial<Record<Difficulty, number>>): number {
  return (mix.easy ?? 0) + (mix.medium ?? 0) + (mix.hard ?? 0)
}

/**
 * Picks `n` items preferring the least exposed. Ties are broken randomly: shuffle first, then a stable sort by
 * servedCount, so equally exposed questions have equal chance.
 */
function pickLeastExposed(pool: readonly BankQuestion[], n: number, randomInt: RandomInt): BankQuestion[] {
  return shuffle(pool, randomInt)
    .sort((a, b) => a.servedCount - b.servedCount)
    .slice(0, n)
}

/**
 * Builds the served paper (§11.1): per section, sample approved questions honoring the difficulty mix,
 * prefer the least-exposed, shuffle question order within the section and option order per question.
 * Sections keep the exam's configured order.
 */
export function buildPaper(
  sections: readonly PaperSectionSpec[],
  bank: readonly BankQuestion[],
  randomInt: RandomInt,
): PaperItem[] {
  const paper: PaperItem[] = []
  for (const spec of sections) {
    const picked: BankQuestion[] = []
    for (const difficulty of ['easy', 'medium', 'hard'] as const) {
      const need = spec.difficultyMix[difficulty] ?? 0
      if (need <= 0) continue
      const pool = bank.filter((q) => q.sectionCode === spec.sectionCode && q.difficulty === difficulty)
      if (pool.length < need)
        throw new PaperBuildError(
          `Not enough approved ${difficulty} ${spec.sectionCode} questions (need ${need}, have ${pool.length})`,
          spec.sectionCode,
          difficulty,
        )
      picked.push(...pickLeastExposed(pool, need, randomInt))
    }
    for (const q of shuffle(picked, randomInt)) {
      paper.push({
        qid: q.id,
        version: q.version,
        section: q.sectionCode,
        optionOrder: shuffle(q.optionIds, randomInt),
      })
    }
  }
  return paper
}

/** Bank coverage check used by preflight (F-EX-07) and bank health (F-QB-09). */
export function bankCoverage(
  sections: readonly PaperSectionSpec[],
  available: (section: string, difficulty: Difficulty) => number,
  targetMultiplier = 10,
) {
  return sections.flatMap((spec) =>
    (['easy', 'medium', 'hard'] as const)
      .filter((d) => (spec.difficultyMix[d] ?? 0) > 0)
      .map((d) => {
        const need = spec.difficultyMix[d] ?? 0
        const have = available(spec.sectionCode, d)
        return {
          section: spec.sectionCode,
          difficulty: d,
          need,
          have,
          target: need * targetMultiplier,
          ok: have >= need,
          healthy: have >= need * targetMultiplier,
        }
      }),
  )
}

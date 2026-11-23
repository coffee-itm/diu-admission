export interface RankInput {
  id: string
  percentage: number
  timeTakenSec: number
  submittedAt: Date | string | number
  disqualified?: boolean
}

export type Ranked<T> = T & { rank: number }

const ts = (d: Date | string | number) => (d instanceof Date ? d.getTime() : new Date(d).getTime())

/**
 * Merit ranking (F-RS-08): percentage desc, time taken asc, submit time asc.
 * Standard competition ranking (1, 2, 2, 4): rows tie only when all three keys are equal.
 * Disqualified candidates are excluded unless `includeDisqualified`.
 */
export function rankMerit<T extends RankInput>(
  rows: readonly T[],
  opts: { includeDisqualified?: boolean } = {},
): Ranked<T>[] {
  const eligible = rows.filter((r) => opts.includeDisqualified || !r.disqualified)
  const sorted = [...eligible].sort(
    (a, b) => b.percentage - a.percentage || a.timeTakenSec - b.timeTakenSec || ts(a.submittedAt) - ts(b.submittedAt),
  )
  const out: Ranked<T>[] = []
  sorted.forEach((row, i) => {
    const prev = sorted[i - 1]
    const tied =
      prev &&
      prev.percentage === row.percentage &&
      prev.timeTakenSec === row.timeTakenSec &&
      ts(prev.submittedAt) === ts(row.submittedAt)
    out.push({ ...row, rank: tied ? out[i - 1]!.rank : i + 1 })
  })
  return out
}

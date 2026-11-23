import { describe, expect, it } from 'vitest'
import { rankMerit } from './ranking'

describe('rankMerit', () => {
  const t = new Date('2026-01-01T10:00:00Z')
  const rows = [
    { id: 'a', percentage: 80, timeTakenSec: 100, submittedAt: t },
    { id: 'b', percentage: 90, timeTakenSec: 200, submittedAt: t },
    { id: 'c', percentage: 80, timeTakenSec: 100, submittedAt: t.toISOString() },
    { id: 'd', percentage: 80, timeTakenSec: 90, submittedAt: t },
    { id: 'e', percentage: 70, timeTakenSec: 50, submittedAt: t.getTime() },
    { id: 'x', percentage: 99, timeTakenSec: 1, submittedAt: t, disqualified: true },
  ]
  it('orders by % desc, time asc, submit asc with competition ranking (1,2,3,3,5)', () => {
    expect(rankMerit(rows).map((r) => [r.id, r.rank])).toEqual([
      ['b', 1],
      ['d', 2],
      ['a', 3],
      ['c', 3],
      ['e', 5],
    ])
  })
  it('breaks ties on submit time', () => {
    const r = rankMerit([
      { id: 'late', percentage: 50, timeTakenSec: 10, submittedAt: new Date(t.getTime() + 1000) },
      { id: 'early', percentage: 50, timeTakenSec: 10, submittedAt: t },
    ])
    expect(r.map((x) => [x.id, x.rank])).toEqual([
      ['early', 1],
      ['late', 2],
    ])
  })
  it('can include disqualified', () => {
    expect(rankMerit(rows, { includeDisqualified: true })[0]!.id).toBe('x')
  })
})

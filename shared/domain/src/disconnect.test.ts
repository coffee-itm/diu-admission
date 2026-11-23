import { describe, expect, it } from 'vitest'
import { decideReconnect } from './disconnect'

describe('reconnect window boundary (§12.5)', () => {
  const limit = 120
  it.each([
    [limit - 1, 'resumed'],
    [limit, 'resumed'],
    [limit + 1, 'disqualified'],
  ])('gap %ss → %s', (gap, decision) => {
    expect(decideReconnect({ serverGapSec: gap, reconnectLimitSec: limit }).decision).toBe(decision)
  })
  it('client can only lengthen the gap', () => {
    expect(decideReconnect({ serverGapSec: 10, clientGapSec: 200, reconnectLimitSec: limit })).toEqual({
      decision: 'disqualified',
      gapSec: 200,
    })
    expect(decideReconnect({ serverGapSec: 200, clientGapSec: 1, reconnectLimitSec: limit }).gapSec).toBe(200)
  })
  it('admin allowance overrides', () => {
    expect(decideReconnect({ serverGapSec: 500, reconnectLimitSec: limit, adminAllowed: true }).decision).toBe(
      'admin_allowed',
    )
  })
  it('cumulative offline cap', () => {
    expect(
      decideReconnect({ serverGapSec: 30, reconnectLimitSec: limit, totalOfflineSec: 280, maxTotalOfflineSec: 300 })
        .decision,
    ).toBe('disqualified')
    expect(
      decideReconnect({ serverGapSec: 20, reconnectLimitSec: limit, totalOfflineSec: 280, maxTotalOfflineSec: 300 })
        .decision,
    ).toBe('resumed')
  })
})

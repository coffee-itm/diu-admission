import { describe, expect, it } from 'vitest'
import {
  applyViolation,
  DEFAULT_VIOLATION_POLICY as P,
  EVENT_SEVERITY,
  fastAnswers,
  isViolationType,
  remainingAllowance,
  resolvePolicy,
  riskLevel,
  riskScore,
  VIOLATION_TYPES,
  type ViolationCounts,
} from './violationPolicy'

function replay(type: string, times: number, policy = P) {
  let counts: ViolationCounts = {}
  const actions: string[] = []
  for (let i = 0; i < times; i++) {
    const d = applyViolation(counts, type, policy)
    counts = d.counts
    actions.push(d.action)
  }
  return actions
}

describe('violation policy thresholds per event type', () => {
  // With weights major=2 and terminateAtScore=10, the score rule terminates the 5th major event.
  it.each([
    ['tab_hidden', ['warn', 'warn', 'final_warn', 'terminate']],
    ['focus_lost', ['warn', 'warn', 'final_warn', 'terminate']],
    ['fullscreen_exit', ['warn', 'warn', 'final_warn', 'terminate']],
    ['viewport_shrunk', ['warn', 'warn', 'final_warn', 'terminate']],
    ['screenshot_attempt', ['warn', 'final_warn', 'terminate']],
    ['devtools', ['final_warn', 'terminate']],
    ['dom_injection', ['final_warn', 'terminate']],
    ['multi_device', ['final_warn', 'terminate']],
    ['automation', ['terminate']],
    ['proctor_multi_face', ['warn', 'final_warn', 'terminate']],
    ['proctor_phone', ['warn', 'final_warn', 'terminate']],
    ['proctor_no_face', ['warn', 'warn', 'warn', 'warn', 'terminate']],
  ])('%s ladder', (type, expected) => {
    expect(replay(type, expected.length)).toEqual(expected)
  })

  it('minor events warn and terminate only via score (0.5 each → 20th)', () => {
    const a = replay('clipboard', 20)
    expect(a.slice(0, 19).every((x) => x === 'warn')).toBe(true)
    expect(a[19]).toBe('terminate')
  })

  it('flag-only events are recorded, never penalized', () => {
    for (const t of ['vm_suspected', 'network_change', 'fast_answers', 'collusion_suspected']) {
      expect(replay(t, 5).every((x) => x === 'record')).toBe(true)
    }
  })

  it('combined majors terminate on score', () => {
    let c: ViolationCounts = { tab_hidden: 2, focus_lost: 2 }
    const d = applyViolation(c, 'fullscreen_exit', P)
    expect(d.riskScore).toBe(10)
    expect(d.action).toBe('terminate')
    expect(d.reason).toMatch(/risk score/)
    c = d.counts
    expect(c.fullscreen_exit).toBe(1)
  })

  it('ignores unknown types and short focus losses', () => {
    expect(applyViolation({}, 'nope', P).action).toBe('none')
    expect(applyViolation({}, 'focus_lost', P, { durationMs: 1000 }).action).toBe('none')
    expect(applyViolation({}, 'focus_lost', P, { durationMs: 2000 }).action).toBe('warn')
  })

  it('onLimit=flag never terminates', () => {
    const p = resolvePolicy({ onLimit: 'flag' })
    expect(replay('automation', 3, p)).toEqual(['final_warn', 'final_warn', 'final_warn'])
  })

  it('warnAfter delays the first warning', () => {
    const p = resolvePolicy({ warnAfter: 2, limits: { tab_hidden: 4 }, terminateAtScore: 100 })
    expect(replay('tab_hidden', 5, p)).toEqual(['record', 'warn', 'warn', 'final_warn', 'terminate'])
  })

  it('does not mutate the input counts', () => {
    const c = { tab_hidden: 1 }
    applyViolation(c, 'tab_hidden', P)
    expect(c.tab_hidden).toBe(1)
  })
})

describe('risk', () => {
  it('levels: low < 4 ≤ medium < 10 ≤ high', () => {
    expect([3.5, 4, 9.5, 10].map(riskLevel)).toEqual(['low', 'medium', 'medium', 'high'])
  })
  it('scores weighted counts and skips flags/unknown/zero', () => {
    expect(riskScore({ tab_hidden: 1, clipboard: 1, devtools: 1, automation: 0, vm_suspected: 3, other: 9 })).toBe(7.5)
    expect(riskScore({})).toBe(0)
  })
  it('remaining allowance is never negative', () => {
    const r = remainingAllowance({ tab_hidden: 5, devtools: 0 }, P)
    expect(r.tab_hidden).toBe(0)
    expect(r.devtools).toBe(1)
  })
  it('resolvePolicy merges nested maps', () => {
    const p = resolvePolicy({ limits: { tab_hidden: 9 }, weights: { minor: 1, major: 2, severe: 5, critical: 100 } })
    expect(p.limits.tab_hidden).toBe(9)
    expect(p.limits.devtools).toBe(1)
    expect(p.weights.minor).toBe(1)
    expect(resolvePolicy(null)).toEqual(P)
  })
  it('every type has a severity', () => {
    expect(VIOLATION_TYPES.every((t) => isViolationType(t) && EVENT_SEVERITY[t])).toBe(true)
  })
})

describe('fastAnswers (#16)', () => {
  it('flags only above 30 % under 3 s', () => {
    const times = Array.from({ length: 100 }, (_, i) => (i < 30 ? 2500 : 3000))
    expect(fastAnswers(times)).toBe(false)
    times[30] = 2500
    expect(fastAnswers(times)).toBe(true)
    expect(fastAnswers([])).toBe(false)
  })
})

// Violation policy engine (§12.2, §12.4). The server recounts events and decides; the client only reports.

export const SEVERITIES = ['minor', 'major', 'severe', 'critical', 'flag'] as const
export type Severity = (typeof SEVERITIES)[number]

/** Detection matrix (§12.2) → default severity. `flag` = recorded and shown to reviewers, never penalized. */
export const EVENT_SEVERITY = {
  tab_hidden: 'major',
  focus_lost: 'major',
  fullscreen_exit: 'major',
  viewport_shrunk: 'major',
  clipboard: 'minor',
  context_menu: 'minor',
  screenshot_attempt: 'major',
  blocked_key: 'minor',
  devtools: 'severe',
  dom_injection: 'severe',
  automation: 'critical',
  vm_suspected: 'flag',
  multi_device: 'severe',
  network_change: 'flag',
  proctor_no_face: 'major',
  proctor_multi_face: 'major',
  proctor_phone: 'major',
  proctor_looking_away: 'major',
  fast_answers: 'flag',
  collusion_suspected: 'flag',
  scrape_suspected: 'severe',
} as const satisfies Record<string, Severity>

export type ViolationType = keyof typeof EVENT_SEVERITY
export const VIOLATION_TYPES = Object.keys(EVENT_SEVERITY) as ViolationType[]

/** Informational client events that are logged but are not violations. */
export const INFO_EVENT_TYPES = [
  'integrity_agreed',
  'fullscreen_entered',
  'fullscreen_unsupported',
  'focus_regained',
  'visible',
  'online',
  'offline',
  'resumed',
  'warning_shown',
] as const
export type InfoEventType = (typeof INFO_EVENT_TYPES)[number]

export function isViolationType(t: string): t is ViolationType {
  return Object.hasOwn(EVENT_SEVERITY, t)
}

export interface ViolationPolicy {
  warnAfter: number
  limits: Partial<Record<ViolationType, number>>
  weights: Record<'minor' | 'major' | 'severe' | 'critical', number>
  terminateAtScore: number
  onLimit: 'terminate' | 'flag'
  afterTerminate: 'disqualify_pending_review' | 'disqualify' | 'none'
  focusLostGraceMs: number
}

export const DEFAULT_VIOLATION_POLICY: ViolationPolicy = {
  warnAfter: 1,
  limits: {
    tab_hidden: 3,
    focus_lost: 3,
    fullscreen_exit: 3,
    viewport_shrunk: 3,
    screenshot_attempt: 2,
    devtools: 1,
    dom_injection: 1,
    multi_device: 1,
    automation: 0,
    proctor_no_face: 5,
    proctor_multi_face: 2,
    proctor_phone: 2,
  },
  weights: { minor: 0.5, major: 2, severe: 5, critical: 100 },
  terminateAtScore: 10,
  onLimit: 'terminate',
  afterTerminate: 'disqualify_pending_review',
  focusLostGraceMs: 1500,
}

export function resolvePolicy(p?: Partial<ViolationPolicy> | null): ViolationPolicy {
  return {
    ...DEFAULT_VIOLATION_POLICY,
    ...p,
    limits: { ...DEFAULT_VIOLATION_POLICY.limits, ...p?.limits },
    weights: { ...DEFAULT_VIOLATION_POLICY.weights, ...p?.weights },
  }
}

export type RiskLevel = 'low' | 'medium' | 'high'

/** Risk level: low < 4 ≤ medium < 10 ≤ high (§12.4). */
export function riskLevel(score: number): RiskLevel {
  return score < 4 ? 'low' : score < 10 ? 'medium' : 'high'
}

export type ViolationCounts = Partial<Record<string, number>>

export function riskScore(counts: ViolationCounts, policy: ViolationPolicy = DEFAULT_VIOLATION_POLICY): number {
  let score = 0
  for (const [type, n] of Object.entries(counts)) {
    if (!n || !isViolationType(type)) continue
    const sev = EVENT_SEVERITY[type]
    if (sev === 'flag') continue
    score += policy.weights[sev] * n
  }
  return score
}

/** Allowance left per limited type (sent to the client in `policy`). Never negative. */
export function remainingAllowance(
  counts: ViolationCounts,
  policy: ViolationPolicy,
): Partial<Record<ViolationType, number>> {
  const out: Partial<Record<ViolationType, number>> = {}
  for (const [type, limit] of Object.entries(policy.limits) as Array<[ViolationType, number]>) {
    out[type] = Math.max(0, limit - (counts[type] ?? 0))
  }
  return out
}

export type PolicyAction = 'none' | 'record' | 'warn' | 'final_warn' | 'terminate'

export interface PolicyDecision {
  action: PolicyAction
  counts: ViolationCounts
  riskScore: number
  riskLevel: RiskLevel
  remaining: Partial<Record<ViolationType, number>>
  /** Why a terminate decision was made. */
  reason?: string
}

/**
 * Applies one violation to the server-side counts and returns the decision. Pure: returns new counts.
 * Ladder: warning → final warning (no allowance left) → terminate (count > limit or score ≥ terminateAtScore).
 * `focus_lost` shorter than `focusLostGraceMs` is ignored (false-positive protection).
 */
export function applyViolation(
  countsIn: ViolationCounts,
  type: string,
  policy: ViolationPolicy,
  meta: { durationMs?: number } = {},
): PolicyDecision {
  const counts = { ...countsIn }
  const finish = (action: PolicyAction, reason?: string): PolicyDecision => {
    const score = riskScore(counts, policy)
    return {
      action,
      counts,
      riskScore: score,
      riskLevel: riskLevel(score),
      remaining: remainingAllowance(counts, policy),
      ...(reason ? { reason } : {}),
    }
  }

  if (!isViolationType(type)) return finish('none')
  if (type === 'focus_lost' && meta.durationMs !== undefined && meta.durationMs < policy.focusLostGraceMs)
    return finish('none')

  counts[type] = (counts[type] ?? 0) + 1
  const sev = EVENT_SEVERITY[type]
  if (sev === 'flag') return finish('record')

  const n = counts[type]!
  const limit = policy.limits[type]
  const score = riskScore(counts, policy)

  if (policy.onLimit === 'terminate') {
    if (limit !== undefined && n > limit) return finish('terminate', `${type} limit exceeded (${n} > ${limit})`)
    if (score >= policy.terminateAtScore) return finish('terminate', `risk score ${score} ≥ ${policy.terminateAtScore}`)
  }
  if (limit !== undefined && n >= limit) return finish('final_warn')
  if (n >= policy.warnAfter) return finish('warn')
  return finish('record')
}

/** Fast-answer flag (detector #16): more than 30 % of answered items under 3 s. */
export function fastAnswers(timesMs: readonly number[], thresholdMs = 3000, ratio = 0.3): boolean {
  if (timesMs.length === 0) return false
  return timesMs.filter((t) => t < thresholdMs).length / timesMs.length > ratio
}

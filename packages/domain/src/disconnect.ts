// Disconnection handling (§12.5).

export type ReconnectDecision = 'resumed' | 'disqualified' | 'admin_allowed'

/**
 * gap = max(serverGap, clientGap): the client can only make the gap longer, never shorter.
 * gap ≤ limit → resumed. Else disqualified unless an admin allowed the reconnect.
 */
export function decideReconnect(input: {
  serverGapSec: number
  clientGapSec?: number | null
  reconnectLimitSec: number
  adminAllowed?: boolean
  totalOfflineSec?: number
  maxTotalOfflineSec?: number | null
}): { decision: ReconnectDecision; gapSec: number } {
  const gapSec = Math.max(input.serverGapSec, input.clientGapSec ?? 0)
  const overTotal = input.maxTotalOfflineSec != null && (input.totalOfflineSec ?? 0) + gapSec > input.maxTotalOfflineSec
  if (gapSec <= input.reconnectLimitSec && !overTotal) return { decision: 'resumed', gapSec }
  if (input.adminAllowed) return { decision: 'admin_allowed', gapSec }
  return { decision: 'disqualified', gapSec }
}

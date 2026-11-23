import type { ExamStatus } from './constants'

/** Structural fields lock once any candidate starts (F-EX-04). */
export const STRUCTURAL_EXAM_FIELDS = [
  'sections',
  'durationMin',
  'securityProfile',
  'renderMode',
  'violationPolicy',
  'reconnectLimitSec',
  'webcamRequired',
] as const

/** Computes the time-driven status of a published exam. Manual states (draft, closed, released, archived) stick. */
export function effectiveExamStatus(
  status: ExamStatus,
  slots: ReadonlyArray<{ startAt: Date; endAt: Date }>,
  now: Date,
): ExamStatus {
  if (status !== 'scheduled' && status !== 'live') return status
  if (slots.length === 0) return status
  const firstStart = Math.min(...slots.map((s) => s.startAt.getTime()))
  if (now.getTime() >= firstStart) return 'live'
  return 'scheduled'
}

export function lastSlotEnd(slots: ReadonlyArray<{ endAt: Date }>): Date | null {
  if (slots.length === 0) return null
  return new Date(Math.max(...slots.map((s) => s.endAt.getTime())))
}

export function isSlotOpen(slot: { startAt: Date; endAt: Date }, now: Date): boolean {
  return now >= slot.startAt && now < slot.endAt
}

/** Deadline = min(start + duration, slot end) — a late start can't run past the slot window. */
export function computeDeadline(startedAt: Date, durationMin: number, slotEnd: Date): Date {
  return new Date(Math.min(startedAt.getTime() + durationMin * 60_000, slotEnd.getTime()))
}

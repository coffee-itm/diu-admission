import { TZDate } from '@date-fns/tz'
import { format, formatDistanceToNowStrict } from 'date-fns'

export const TZ = 'Asia/Dhaka'
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? format(new TZDate(iso, TZ), 'd MMM yyyy, h:mm a') : '—'
export const fmtDate = (iso: string | null | undefined) => (iso ? format(new TZDate(iso, TZ), 'd MMM yyyy') : '—')
export const ago = (iso: string | null | undefined) =>
  iso ? formatDistanceToNowStrict(new Date(iso), { addSuffix: true }) : '—'
/** <input type="datetime-local"> value in Asia/Dhaka ↔ ISO UTC. */
export const toLocalInput = (iso: string | null | undefined) =>
  iso ? format(new TZDate(iso, TZ), "yyyy-MM-dd'T'HH:mm") : ''
export const fromLocalInput = (v: string) => (v ? new Date(`${v}:00+06:00`).toISOString() : null)
export const mmss = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
export const pct = (n: number | null | undefined) => (n === null || n === undefined ? '—' : `${Number(n).toFixed(1)}%`)
export const ROLE_LABEL: Record<string, string> = {
  admin: 'Admin',
  dean: 'Dean',
  dept_head: 'Department Head',
  faculty_member: 'Faculty Member',
  candidate: 'Candidate',
}
export const STATUS_TONE: Record<string, 'neutral' | 'primary' | 'success' | 'warning' | 'danger'> = {
  draft: 'neutral',
  submitted: 'primary',
  dept_approved: 'primary',
  approved: 'success',
  changes_requested: 'warning',
  rejected: 'danger',
  retired: 'neutral',
  scheduled: 'primary',
  live: 'success',
  closed: 'neutral',
  results_released: 'success',
  archived: 'neutral',
  online: 'success',
  offline: 'danger',
  expired: 'neutral',
  terminated: 'danger',
  disqualified: 'danger',
  active: 'success',
  low: 'success',
  medium: 'warning',
  high: 'danger',
  clear: 'success',
  flagged: 'warning',
  pending_review: 'warning',
  cleared: 'success',
  suspicious: 'warning',
  withheld: 'warning',
  released: 'success',
  ELIGIBLE: 'success',
  CONDITIONALLY_ELIGIBLE: 'warning',
  NOT_ELIGIBLE: 'danger',
}
export const human = (s: string) => s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())

import { TZDate } from '@date-fns/tz'
import { format, formatDistanceToNowStrict } from 'date-fns'

// All times shown in Asia/Dhaka (F-EX-01), stored UTC.
export const TZ = 'Asia/Dhaka'
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? format(new TZDate(iso, TZ), 'EEE d MMM yyyy, h:mm a') : '—'
export const fmtTime = (iso: string) => format(new TZDate(iso, TZ), 'h:mm a')
export const fromNow = (iso: string) => formatDistanceToNowStrict(new Date(iso), { addSuffix: true })
export function clock(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  return `${h ? `${h}:` : ''}${String(m).padStart(h ? 2 : 1, '0')}:${String(sec).padStart(2, '0')}`
}

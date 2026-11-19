import type { Action } from '@diu/domain'
import type { ExamRow } from '@diu/schemas'
import { TZ } from '../lib/format'
import { TZDate } from '@date-fns/tz'

export interface AttentionItem {
  id: string
  title: string
  detail?: string
  to: string
  cta: string
}

const dayKey = (d: Date) => {
  const t = new TZDate(d, TZ)
  return `${t.getFullYear()}-${t.getMonth()}-${t.getDate()}`
}

/** What needs the user's attention now, from data Home already fetches. Pure: `now` and `can` are injected. */
export function attentionItems({
  queue,
  exams,
  now,
  can,
}: {
  queue: number
  exams: ExamRow[]
  now: Date
  can: (a: Action) => boolean
}): AttentionItem[] {
  const items: AttentionItem[] = []
  if (queue > 0 && (can('question.review_dept') || can('question.approve_final')))
    items.push({
      id: 'review',
      title: `${queue} ${queue === 1 ? 'question awaits' : 'questions await'} your review`,
      to: '/reviews',
      cta: 'Review',
    })
  if (!can('exam.view')) return items
  for (const e of exams) {
    if (e.status === 'live' && can('live.view'))
      items.push({
        id: `live-${e.id}`,
        title: `${e.title} is live`,
        detail: 'Candidates are sitting it now',
        to: `/live?exam=${e.id}`,
        cta: 'Open live console',
      })
    const today = e.status === 'scheduled' && e.slots.some((s) => dayKey(new Date(s.startAt)) === dayKey(now))
    if (today)
      items.push({ id: `today-${e.id}`, title: `${e.title} starts today`, to: `/exams/${e.id}`, cta: 'View exam' })
    const regOpen =
      ['scheduled', 'live'].includes(e.status) && new Date(e.regStartAt) <= now && now <= new Date(e.regEndAt)
    if (regOpen)
      items.push({
        id: `reg-${e.id}`,
        title: `Registration is open for ${e.title}`,
        to: `/exams/${e.id}`,
        cta: 'View exam',
      })
    if (e.status === 'closed' && !e.releasedAt && can('results.view'))
      items.push({
        id: `release-${e.id}`,
        title: `Results for ${e.title} are not released`,
        to: `/results?exam=${e.id}`,
        cta: 'Open results',
      })
  }
  return items
}

import type { Crumb } from '@diu/ui'

/** Section label per first path segment, and what one record of it is called. */
const SECTION: Record<string, { label: string; one?: string; add?: string }> = {
  questions: { label: 'Questions', one: 'Question', add: 'New question' },
  reviews: { label: 'Review queue' },
  exams: { label: 'Exams', one: 'Exam', add: 'New exam' },
  live: { label: 'Live console' },
  integrity: { label: 'Integrity', one: 'Case' },
  results: { label: 'Results' },
  analytics: { label: 'Analytics' },
  ask: { label: 'Ask the data' },
  users: { label: 'Users' },
  org: { label: 'Org units' },
  settings: { label: 'Settings' },
  audit: { label: 'Audit log' },
  health: { label: 'System health' },
  gallery: { label: 'Gallery' },
}

/** Breadcrumb trail for a console path (pure). Every item but the last carries an `href`; the last is the page. */
export function crumbsFor(pathname: string): Crumb[] {
  const parts = pathname.split('?')[0]!.split('/').filter(Boolean)
  const home: Crumb = { label: 'Home', href: '/' }
  const section = parts[0] ? SECTION[parts[0]] : undefined
  if (!parts[0] || !section) return [{ label: 'Home' }]
  const base = `/${parts[0]}`
  const trail: Crumb[] = [home, { label: section.label, href: base }]
  const rest = parts.slice(1)
  if (rest.length === 0) return last(trail)
  if (rest[0] === 'new' && section.add) return last([...trail, { label: section.add }])
  if (!section.one) return last(trail)
  trail.push({ label: section.one, href: `${base}/${rest[0]}` })
  if (rest[1] === 'edit') trail.push({ label: 'Edit' })
  return last(trail)
}

/** The current page is the last crumb and is never a link. */
function last(trail: Crumb[]): Crumb[] {
  return [...trail.slice(0, -1), { label: trail[trail.length - 1]!.label }]
}

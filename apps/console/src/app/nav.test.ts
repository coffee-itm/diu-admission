import { describe, expect, it } from 'vitest'
import { authorize, type Actor, type Role } from '@diu/domain'
import { NAV, visibleSections } from './nav'

const DEPT = 'd1'
const actor = (role: Role): Actor => ({
  id: 'u1',
  role,
  scopes:
    role === 'admin'
      ? [{ type: 'university' }]
      : role === 'dean'
        ? [{ type: 'faculty', facultyId: 'f1' }]
        : [{ type: 'department', departmentId: DEPT }],
})
const seen = (role: Role) => {
  const a = actor(role)
  return visibleSections((x) => authorize(a, x))
}
const paths = (role: Role) => seen(role).flatMap((s) => s.items.map((i) => i.to))

describe('console navigation', () => {
  it('admin sees all 14 items in four sections', () => {
    expect(paths('admin')).toHaveLength(14)
    expect(NAV).toHaveLength(14)
    expect(seen('admin').map((s) => s.label)).toEqual(['Work', 'Operations', 'Insight', 'Administration'])
  })
  it('faculty member never sees Users, Settings, Audit or Health', () => {
    const p = paths('faculty_member')
    for (const hidden of ['/users', '/settings', '/audit', '/health']) expect(p).not.toContain(hidden)
    expect(p).toContain('/')
    expect(p).toContain('/questions')
  })
  it('groups with no visible items drop out', () => {
    const labels = seen('faculty_member').map((s) => s.label)
    expect(labels).not.toContain('Operations')
    for (const s of seen('faculty_member')) expect(s.items.length).toBeGreaterThan(0)
  })
  it('a user who can do nothing still gets Home', () => {
    expect(visibleSections(() => false).flatMap((s) => s.items.map((i) => i.to))).toEqual(['/'])
  })
  it('keeps item order within a section', () => {
    expect(seen('admin')[0]!.items.map((i) => i.to)).toEqual(['/', '/questions', '/reviews', '/exams'])
  })
})

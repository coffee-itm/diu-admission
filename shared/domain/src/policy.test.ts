import { describe, expect, it } from 'vitest'
import {
  ACTIONS,
  assignableRoles,
  authorize,
  canManageUser,
  scopeFilter,
  scopeTypeForRole,
  type Action,
  type Actor,
  type ResourceRef,
} from './policy'

// Policy matrix test (§3.3): every role × action cell, for a resource inside and outside the actor's scope.
const F1 = 'fac-1'
const F2 = 'fac-2'
const D1 = 'dep-1' // in F1
const D2 = 'dep-2' // in F2

const actors: Record<string, Actor> = {
  admin: { id: 'u-admin', role: 'admin', scopes: [{ type: 'university' }] },
  deanU: { id: 'u-deanU', role: 'dean', scopes: [{ type: 'university' }] },
  deanF: { id: 'u-deanF', role: 'dean', scopes: [{ type: 'faculty', facultyId: F1 }] },
  head: { id: 'u-head', role: 'dept_head', scopes: [{ type: 'department', departmentId: D1, facultyId: F1 }] },
  member: { id: 'u-member', role: 'faculty_member', scopes: [{ type: 'department', departmentId: D1, facultyId: F1 }] },
  cand: { id: 'u-cand', role: 'candidate', scopes: [] },
}

const own: ResourceRef = { facultyId: F1, departmentId: D1, authorId: 'u-member', candidateId: 'u-cand' }
const ownDeptOtherAuthor: ResourceRef = { facultyId: F1, departmentId: D1, authorId: 'u-x', candidateId: 'u-other' }
const other: ResourceRef = { facultyId: F2, departmentId: D2, authorId: 'u-y', candidateId: 'u-other' }

type Cell = [boolean, boolean, boolean] // [in scope (own), own dept other author, other faculty]
const Y: Cell = [true, true, true]
const N: Cell = [false, false, false]
const SCOPED: Cell = [true, true, false]
const AUTHOR: Cell = [true, false, false]

// prettier-ignore
const MATRIX: Record<Action, Record<keyof typeof actors, Cell>> = {
  'users.manage':           { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'settings.manage':        { admin: Y, deanU: N, deanF: N, head: N, member: N, cand: N },
  'org.manage':             { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'org.view':               { admin: Y, deanU: Y, deanF: Y, head: Y, member: Y, cand: N },
  'programs.view_public':   { admin: Y, deanU: Y, deanF: Y, head: Y, member: Y, cand: Y },
  'question.write':         { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: SCOPED, cand: N },
  'question.ai':            { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: SCOPED, cand: N },
  'question.view':          { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: AUTHOR, cand: N },
  'question.view_key':      { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: AUTHOR, cand: N },
  'question.review_dept':   { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'question.approve_final': { admin: Y, deanU: Y, deanF: SCOPED, head: N, member: N, cand: N },
  'exam.view':              { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'exam.manage':            { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'exam.security':          { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'live.view':              { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'live.act':               { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'integrity.view':         { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'integrity.decide':       { admin: Y, deanU: Y, deanF: SCOPED, head: N, member: N, cand: N },
  'integrity.recommend':    { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'release.manage':         { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'results.view':           { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: N, cand: N },
  'result.view_own':        { admin: N, deanU: N, deanF: N, head: N, member: N, cand: AUTHOR },
  'analytics.view':         { admin: Y, deanU: Y, deanF: SCOPED, head: SCOPED, member: AUTHOR, cand: N },
  'audit.view':             { admin: Y, deanU: Y, deanF: N, head: N, member: N, cand: N },
  'override':               { admin: Y, deanU: N, deanF: N, head: N, member: N, cand: N },
}

describe('policy matrix', () => {
  it('covers every action', () => {
    expect(Object.keys(MATRIX).sort()).toEqual([...ACTIONS].sort())
  })
  for (const action of ACTIONS) {
    for (const [name, actor] of Object.entries(actors)) {
      const [a, b, c] = MATRIX[action][name as keyof typeof actors]!
      it(`${name} × ${action} → own:${a} dept:${b} other:${c}`, () => {
        expect(authorize(actor, action, own)).toBe(a)
        expect(authorize(actor, action, ownDeptOtherAuthor)).toBe(b)
        expect(authorize(actor, action, other)).toBe(c)
        // Route-guard form (no resource): allowed if allowed anywhere.
        expect(authorize(actor, action)).toBe(a || b || c)
      })
    }
  }
})

describe('scopeFilter', () => {
  it('maps actors to row filters', () => {
    expect(scopeFilter(actors.admin!, 'results.view')).toEqual({ kind: 'all' })
    expect(scopeFilter(actors.deanF!, 'results.view')).toEqual({ kind: 'faculty', facultyIds: [F1] })
    expect(scopeFilter(actors.head!, 'results.view')).toEqual({ kind: 'department', departmentIds: [D1] })
    expect(scopeFilter(actors.member!, 'question.view')).toEqual({
      kind: 'author',
      authorId: 'u-member',
      departmentIds: [D1],
    })
    expect(scopeFilter(actors.member!, 'question.write')).toEqual({ kind: 'department', departmentIds: [D1] })
    expect(scopeFilter(actors.member!, 'results.view')).toEqual({ kind: 'none' })
    expect(scopeFilter(actors.cand!, 'result.view_own')).toEqual({ kind: 'none' })
  })
})

describe('user management', () => {
  it('assignable roles follow the hierarchy', () => {
    expect(assignableRoles(actors.admin!)).toEqual(['dean', 'dept_head', 'faculty_member'])
    expect(assignableRoles(actors.deanF!)).toEqual(['dept_head', 'faculty_member'])
    expect(assignableRoles(actors.head!)).toEqual(['faculty_member'])
    expect(assignableRoles(actors.member!)).toEqual([])
    expect(assignableRoles(actors.cand!)).toEqual([])
  })
  it('scope types per role', () => {
    expect(scopeTypeForRole('admin')).toBe('university')
    expect(scopeTypeForRole('dean')).toEqual(['university', 'faculty'])
    expect(scopeTypeForRole('faculty_member')).toBe('department')
    expect(scopeTypeForRole('candidate')).toBeNull()
  })
  it('canManageUser checks role, scope shape and scope membership', () => {
    const dept1 = { scopeType: 'department' as const, facultyId: F1, departmentId: D1 }
    const dept2 = { scopeType: 'department' as const, facultyId: F2, departmentId: D2 }
    expect(canManageUser(actors.admin!, 'dean', { scopeType: 'university' })).toBe(true)
    expect(canManageUser(actors.deanU!, 'dean', { scopeType: 'faculty', facultyId: F1 })).toBe(false)
    expect(canManageUser(actors.deanU!, 'dept_head', { scopeType: 'university' })).toBe(false)
    expect(canManageUser(actors.deanF!, 'dept_head', dept1)).toBe(true)
    expect(canManageUser(actors.deanF!, 'dept_head', dept2)).toBe(false)
    expect(canManageUser(actors.head!, 'faculty_member', dept1)).toBe(true)
    expect(canManageUser(actors.head!, 'faculty_member', dept2)).toBe(false)
    expect(canManageUser(actors.head!, 'dept_head', dept1)).toBe(false)
    expect(canManageUser(actors.admin!, 'dean', { scopeType: 'department', departmentId: D1 })).toBe(false)
  })
})

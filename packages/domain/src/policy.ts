import type { Role, ScopeType } from './constants'

// Single authorization module (§3.3, §13.3). Every API route and scoped query goes through here.

export interface Scope {
  type: ScopeType
  facultyId?: string | null
  departmentId?: string | null
}

export interface Actor {
  id: string
  role: Role
  scopes: readonly Scope[]
}

/** What an action is performed on. Services must pass BOTH facultyId and departmentId when known. */
export interface ResourceRef {
  facultyId?: string | null
  departmentId?: string | null
  authorId?: string | null
  candidateId?: string | null
}

export const ACTIONS = [
  'users.manage',
  'settings.manage',
  'org.manage',
  'org.view',
  'programs.view_public',
  'question.write',
  'question.ai',
  'question.view',
  'question.view_key',
  'question.review_dept',
  'question.approve_final',
  'exam.view',
  'exam.manage',
  'exam.security',
  'live.view',
  'live.act',
  'integrity.view',
  'integrity.decide',
  'integrity.recommend',
  'release.manage',
  'results.view',
  'result.view_own',
  'analytics.view',
  'audit.view',
  'override',
] as const
export type Action = (typeof ACTIONS)[number]

const isUniversity = (a: Actor) =>
  a.role === 'admin' || (a.role === 'dean' && a.scopes.some((s) => s.type === 'university'))
const facultyIds = (a: Actor) => a.scopes.filter((s) => s.type === 'faculty' && s.facultyId).map((s) => s.facultyId!)
const departmentIds = (a: Actor) =>
  a.scopes.filter((s) => s.type === 'department' && s.departmentId).map((s) => s.departmentId!)

const inOwnFaculty = (a: Actor, r?: ResourceRef) => !!r?.facultyId && facultyIds(a).includes(r.facultyId)
const inOwnDept = (a: Actor, r?: ResourceRef) => !!r?.departmentId && departmentIds(a).includes(r.departmentId)

/** Hierarchical scope check for staff below the university level. */
function scoped(
  a: Actor,
  r: ResourceRef | undefined,
  levels: { dean?: boolean; dept_head?: boolean; faculty_member?: boolean },
) {
  if (isUniversity(a)) return true
  if (a.role === 'dean') return !!levels.dean && (r === undefined || inOwnFaculty(a, r))
  if (a.role === 'dept_head') return !!levels.dept_head && (r === undefined || inOwnDept(a, r))
  if (a.role === 'faculty_member') return !!levels.faculty_member && (r === undefined || inOwnDept(a, r))
  return false
}

const isStaff = (a: Actor) => a.role !== 'candidate'

/**
 * authorize(actor, action, resource?) — `resource` omitted means "may the actor do this somewhere in scope?"
 * (used for route guards); with a resource it is the exact check (used in services).
 */
export function authorize(actor: Actor, action: Action, resource?: ResourceRef): boolean {
  switch (action) {
    case 'programs.view_public':
      return true
    case 'result.view_own':
      return actor.role === 'candidate' && (resource === undefined || resource.candidateId === actor.id)
    case 'settings.manage':
    case 'override':
      return actor.role === 'admin'
    case 'org.manage':
    case 'exam.manage':
    case 'exam.security':
    case 'live.act':
    case 'release.manage':
    case 'audit.view':
      return isUniversity(actor)
    case 'org.view':
      return isStaff(actor)
    case 'users.manage':
      return scoped(actor, resource, { dean: true, dept_head: true })
    case 'question.write':
    case 'question.ai':
      return scoped(actor, resource, { dean: true, dept_head: true, faculty_member: true })
    case 'question.view':
    case 'question.view_key':
      if (actor.role === 'faculty_member')
        return resource === undefined || (inOwnDept(actor, resource) && resource.authorId === actor.id)
      return scoped(actor, resource, { dean: true, dept_head: true })
    case 'question.review_dept':
      return scoped(actor, resource, { dean: true, dept_head: true })
    case 'question.approve_final':
      return scoped(actor, resource, { dean: true })
    case 'exam.view':
    case 'live.view':
    case 'integrity.view':
    case 'results.view':
      return scoped(actor, resource, { dean: true, dept_head: true })
    case 'integrity.decide':
      return scoped(actor, resource, { dean: true })
    case 'integrity.recommend':
      return scoped(actor, resource, { dean: true, dept_head: true })
    case 'analytics.view':
      if (actor.role === 'faculty_member') return resource === undefined || resource.authorId === actor.id
      return scoped(actor, resource, { dean: true, dept_head: true })
  }
}

export type ScopeFilter =
  | { kind: 'all' }
  | { kind: 'faculty'; facultyIds: string[] }
  | { kind: 'department'; departmentIds: string[] }
  | { kind: 'author'; authorId: string; departmentIds: string[] }
  | { kind: 'none' }

/** Row filter for scoped list queries. Services translate it into SQL WHERE clauses. */
export function scopeFilter(actor: Actor, action: Action): ScopeFilter {
  if (!authorize(actor, action)) return { kind: 'none' }
  if (isUniversity(actor)) return { kind: 'all' }
  if (actor.role === 'dean') return { kind: 'faculty', facultyIds: facultyIds(actor) }
  if (
    actor.role === 'faculty_member' &&
    (action === 'question.view' || action === 'question.view_key' || action === 'analytics.view')
  )
    return { kind: 'author', authorId: actor.id, departmentIds: departmentIds(actor) }
  if (actor.role === 'dept_head' || actor.role === 'faculty_member')
    return { kind: 'department', departmentIds: departmentIds(actor) }
  return { kind: 'none' }
}

/** Which roles an actor may invite or assign (§3.3 "Manage users & roles"). Admins are created by CLI only. */
export function assignableRoles(actor: Actor): Role[] {
  switch (actor.role) {
    case 'admin':
      return ['dean', 'dept_head', 'faculty_member']
    case 'dean':
      return ['dept_head', 'faculty_member']
    case 'dept_head':
      return ['faculty_member']
    default:
      return []
  }
}

/** Valid scope shape per role. */
export function scopeTypeForRole(role: Role): ScopeType | ScopeType[] | null {
  switch (role) {
    case 'admin':
      return 'university'
    case 'dean':
      return ['university', 'faculty']
    case 'dept_head':
    case 'faculty_member':
      return 'department'
    default:
      return null
  }
}

/** Can `actor` create/modify a staff user with `role` at the target scope? */
export function canManageUser(actor: Actor, role: Role, target: ResourceRef & { scopeType: ScopeType }): boolean {
  if (!assignableRoles(actor).includes(role)) return false
  const allowed = scopeTypeForRole(role)
  const ok = Array.isArray(allowed) ? allowed.includes(target.scopeType) : allowed === target.scopeType
  if (!ok) return false
  if (target.scopeType === 'university') return actor.role === 'admin'
  return authorize(actor, 'users.manage', target)
}

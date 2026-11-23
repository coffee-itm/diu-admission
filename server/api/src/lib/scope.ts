import { departments, inArray, programs, sql, type SQL } from '@diu/db'
import { scopeFilter, type Action, type Actor } from '@diu/domain'

/**
 * Scope → SQL over `programs` joined with `departments` (candidates are scoped by their program, §3.2).
 * Callers must join programs + departments.
 */
export function programScope(actor: Actor, action: Action): SQL | undefined {
  const f = scopeFilter(actor, action)
  switch (f.kind) {
    case 'all':
      return undefined
    case 'faculty':
      return f.facultyIds.length ? inArray(departments.facultyId, f.facultyIds) : sql`false`
    case 'department':
    case 'author':
      return f.departmentIds.length ? inArray(programs.departmentId, f.departmentIds) : sql`false`
    case 'none':
      return sql`false`
  }
}

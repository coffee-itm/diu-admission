import { z } from 'zod'
import { ROLES, SCOPE_TYPES } from '@diu/domain'
import { email, password, uuid } from './common'

export const inviteBody = z.object({
  email,
  name: z.string().trim().min(2).max(120),
  role: z.enum(['dean', 'dept_head', 'faculty_member']),
  scope: z.object({ type: z.enum(SCOPE_TYPES), facultyId: uuid.nullish(), departmentId: uuid.nullish() }),
})
export const acceptInviteBody = z.object({ name: z.string().trim().min(2).max(120).optional(), password })
export const updateUserBody = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: z.enum(['dean', 'dept_head', 'faculty_member']).optional(),
  scope: inviteBody.shape.scope.optional(),
  status: z.enum(['active', 'disabled']).optional(),
})
export const userRow = z.object({
  id: uuid,
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  status: z.string(),
  totpEnabled: z.boolean(),
  lastLoginAt: z.string().nullable(),
  scopes: z.array(
    z.object({ type: z.enum(SCOPE_TYPES), facultyId: z.string().nullable(), departmentId: z.string().nullable() }),
  ),
})
export type UserRow = z.infer<typeof userRow>

export const facultyBody = z.object({
  code: z.string().trim().min(2).max(16).toUpperCase(),
  name: z.string().trim().min(2).max(160),
})
export const departmentBody = facultyBody.extend({ facultyId: uuid })
export const programBody = facultyBody.extend({ departmentId: uuid, active: z.boolean().default(true) })

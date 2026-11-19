import { z } from 'zod'

export const ERROR_CODES = [
  'VALIDATION_FAILED',
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'RATE_LIMITED',
  'EMAIL_NOT_VERIFIED',
  'EXAM_NOT_OPEN',
  'ALREADY_ATTEMPTED',
  'SEB_REQUIRED',
  'SESSION_EXPIRED',
  'SESSION_TERMINATED',
  'RECONNECT_WINDOW_EXCEEDED',
  'STALE_SEQ',
  'RESULT_WITHHELD',
  'QUESTION_IN_USE',
  'EXAM_LOCKED',
  'INVALID_TRANSITION',
  'MFA_REQUIRED',
  'INTERNAL',
] as const
export type ErrorCode = (typeof ERROR_CODES)[number]

export const errorEnvelope = z.object({
  error: z.object({ code: z.enum(ERROR_CODES), message: z.string(), details: z.unknown().optional() }),
  requestId: z.string(),
  serverTime: z.string(),
})
export type ErrorEnvelope = z.infer<typeof errorEnvelope>

export const uuid = z.uuid()
export const isoDate = z.iso.datetime({ offset: true })
export const email = z.string().trim().toLowerCase().pipe(z.email().max(254))
export const password = z.string().min(10, 'At least 10 characters').max(256)
export const otpCode = z.string().regex(/^\d{6}$/, '6 digits')

/** BD mobile (F-AUTH-01), normalized to +8801XXXXXXXXX. */
export const BD_PHONE = /^(?:\+?880|0)?1[3-9]\d{8}$/
export const bdPhone = z
  .string()
  .trim()
  .regex(BD_PHONE, 'Enter a valid Bangladeshi mobile number')
  .transform((s) => '+880' + s.replace(/^(?:\+?880|0)/, ''))

export const pagination = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
})

export const okResponse = z.object({ ok: z.literal(true) })

/** Query-string boolean: "true"/"1" → true, "false"/"0" → false (z.coerce.boolean treats "false" as true). */
export const qsBool = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1')

/** `.partial()` keeps `.default()`s in Zod 4 — PATCH bodies must not invent values. Strips defaults first. */
export function patchOf<S extends z.ZodRawShape>(obj: z.ZodObject<S>) {
  const shape: Record<string, z.ZodType> = {}
  for (const [k, v] of Object.entries(obj.shape)) {
    let inner = v as z.ZodType
    while (inner instanceof z.ZodDefault) inner = inner.def.innerType as z.ZodType
    shape[k] = inner.optional()
  }
  return z.object(shape) as unknown as z.ZodObject<{
    [K in keyof S]: z.ZodOptional<z.ZodType<Exclude<z.output<S[K]>, undefined>>>
  }>
}

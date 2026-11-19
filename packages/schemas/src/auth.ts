import { z } from 'zod'
import { HSC_GROUPS, ROLES, SCOPE_TYPES } from '@diu/domain'
import { bdPhone, email, otpCode, password, uuid } from './common'

/** Cloudflare Turnstile response token; only enforced by the API when TURNSTILE_SECRET is set. */
const turnstileToken = z.string().max(2048).optional()

export const registerBody = z.object({
  fullName: z.string().trim().min(2).max(120),
  email,
  phone: bdPhone,
  programId: uuid,
  sscGpa: z.number().min(1).max(5),
  hscGpa: z.number().min(1).max(5),
  hscGroup: z.enum(HSC_GROUPS),
  password,
  turnstileToken,
})
export type RegisterBody = z.input<typeof registerBody>

export const verifyEmailBody = z.object({ email, code: otpCode })
export const resendOtpBody = z.object({ email, purpose: z.enum(['verify_email', 'reset_password']) })
export const loginBody = z.object({ email, password: z.string().min(1).max(256), turnstileToken })
export const forgotBody = z.object({ email, turnstileToken })
export const resetBody = z.object({ email, code: otpCode, password })
export const mfaVerifyBody = z.object({
  mfaToken: z.string().min(10),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
  recoveryCode: z.string().min(8).max(32).optional(),
})
export const mfaSetupBody = z.object({ mfaToken: z.string().min(10) })

export const scope = z.object({
  type: z.enum(SCOPE_TYPES),
  facultyId: uuid.nullish(),
  departmentId: uuid.nullish(),
})

export const meResponse = z.object({
  id: uuid,
  email: z.string(),
  name: z.string(),
  role: z.enum(ROLES),
  emailVerified: z.boolean(),
  totpEnabled: z.boolean(),
  scopes: z.array(scope),
  profile: z
    .object({
      fullName: z.string(),
      phone: z.string(),
      programId: uuid,
      programName: z.string(),
      sscGpa: z.number(),
      hscGpa: z.number(),
      hscGroup: z.string(),
    })
    .nullable(),
})
export type Me = z.infer<typeof meResponse>

/** Login either yields tokens or asks for the second factor. */
export const loginResponse = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), accessToken: z.string(), expiresIn: z.number(), user: meResponse }),
  z.object({ status: z.literal('mfa_required'), mfaToken: z.string() }),
  z.object({ status: z.literal('mfa_setup_required'), mfaToken: z.string() }),
])
export type LoginResponse = z.infer<typeof loginResponse>

export const tokenResponse = z.object({ accessToken: z.string(), expiresIn: z.number(), user: meResponse })
export const mfaSetupResponse = z.object({ secret: z.string(), otpauthUrl: z.string(), qrDataUrl: z.string() })
export const mfaVerifyResponse = tokenResponse.extend({ recoveryCodes: z.array(z.string()).optional() })

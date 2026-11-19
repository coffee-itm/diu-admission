/** Guided sign-up (R-067): which fields each step owns and the per-step checks. Pure; the server stays the authority. */
export type SignupFields = {
  fullName: string
  email: string
  phone: string
  programId: string
  sscGpa: string
  hscGpa: string
  hscGroup: string
  password: string
}
export type SignupField = keyof SignupFields

export const SIGNUP_STEPS = [
  { id: 'account', label: 'Account' },
  { id: 'academics', label: 'Academics' },
  { id: 'program', label: 'Program' },
]

/** Fields owned by each step, in on-screen order (the first invalid one gets focus). */
export const STEP_FIELDS: readonly (readonly SignupField[])[] = [
  ['fullName', 'email', 'phone', 'password'],
  ['sscGpa', 'hscGpa', 'hscGroup'],
  ['programId'],
]

/** Element id of each field's control (also its data-testid). */
export const FIELD_ID: Record<SignupField, string> = {
  fullName: 'su-name',
  email: 'su-email',
  phone: 'su-phone',
  password: 'su-password',
  sscGpa: 'su-ssc',
  hscGpa: 'su-hsc',
  hscGroup: 'su-group',
  programId: 'su-program',
}

const PHONE = /^(?:\+?880|0)?1[3-9]\d{8}$/
const gpaError = (v: string) => {
  const n = Number(v)
  return v.trim() === '' || !Number.isFinite(n) || n < 1 || n > 5 ? 'Enter a GPA between 1.00 and 5.00' : undefined
}

/** Errors for one step's fields only. `{}` means the step may advance. */
export function validateStep(step: number, f: SignupFields): Partial<Record<SignupField, string>> {
  const e: Partial<Record<SignupField, string>> = {}
  if (step === 0) {
    if (f.fullName.trim().length < 2) e.fullName = 'Enter your full name'
    if (!f.email.trim()) e.email = 'Enter your email address'
    if (!PHONE.test(f.phone.trim())) e.phone = 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX)'
    if (f.password.length < 10) e.password = 'At least 10 characters'
  } else if (step === 1) {
    const ssc = gpaError(f.sscGpa)
    const hsc = gpaError(f.hscGpa)
    if (ssc) e.sscGpa = ssc
    if (hsc) e.hscGpa = hsc
  } else if (!f.programId) e.programId = 'Choose your program'
  return e
}

/** First field of `step` that has an error, for focus. */
export const firstInvalid = (step: number, errors: Record<string, string>) => STEP_FIELDS[step]?.find((k) => errors[k])

/** Earliest step that owns a failing field; keys no step owns (e.g. a captcha error) stay on the last step. */
export function stepForErrors(errors: Record<string, string>): number {
  const i = STEP_FIELDS.findIndex((fields) => fields.some((k) => errors[k]))
  return i === -1 ? STEP_FIELDS.length - 1 : i
}

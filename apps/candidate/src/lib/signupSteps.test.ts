import { describe, expect, it } from 'vitest'
import { FIELD_ID, firstInvalid, STEP_FIELDS, stepForErrors, validateStep, type SignupFields } from './signupSteps'

const ok: SignupFields = {
  fullName: 'Rahima Khatun',
  email: 'r@e2e.test',
  phone: '01712345678',
  programId: 'p1',
  sscGpa: '5',
  hscGpa: '4.83',
  hscGroup: 'science',
  password: 'correct-horse-staple',
}

describe('validateStep', () => {
  it('accepts a complete form at every step', () => {
    for (const s of [0, 1, 2]) expect(validateStep(s, ok)).toEqual({})
  })
  it('step 0: password at least 10 characters (boundary 9 / 10)', () => {
    expect(validateStep(0, { ...ok, password: '123456789' }).password).toBeDefined()
    expect(validateStep(0, { ...ok, password: '1234567890' }).password).toBeUndefined()
  })
  it('step 0: Bangladeshi mobile numbers only', () => {
    for (const phone of ['01712345678', '+8801712345678', '8801712345678', ' 01912345678 '])
      expect(validateStep(0, { ...ok, phone }).phone, phone).toBeUndefined()
    for (const phone of ['', '0171234567', '01212345678', '12345'])
      expect(validateStep(0, { ...ok, phone }).phone, phone).toBeDefined()
  })
  it('step 0: name and email are required', () => {
    expect(Object.keys(validateStep(0, { ...ok, fullName: ' a ', email: ' ' }))).toEqual(['fullName', 'email'])
  })
  it('step 0 ignores the other steps', () => {
    expect(validateStep(0, { ...ok, sscGpa: '', hscGpa: '9', programId: '' })).toEqual({})
  })
  it('step 1: GPA must be 1-5 (inclusive) and present', () => {
    for (const v of ['1', '5', '3.25']) expect(validateStep(1, { ...ok, sscGpa: v }).sscGpa, v).toBeUndefined()
    for (const v of ['', ' ', '0.99', '5.01', 'abc', '0'])
      expect(validateStep(1, { ...ok, hscGpa: v }).hscGpa, v).toBeDefined()
    expect(validateStep(1, { ...ok, password: '', programId: '' })).toEqual({})
  })
  it('step 2: program is required', () => {
    expect(validateStep(2, { ...ok, programId: '' }).programId).toBeDefined()
    expect(validateStep(2, { ...ok, password: '', sscGpa: '' })).toEqual({})
  })
})

describe('field to step mapping', () => {
  it('every field belongs to exactly one step and has an id', () => {
    const all = STEP_FIELDS.flat()
    expect(new Set(all).size).toBe(all.length)
    expect(all.sort()).toEqual(Object.keys(ok).sort())
    for (const k of all) expect(FIELD_ID[k]).toMatch(/^su-/)
  })
  it('server errors jump to the earliest owning step', () => {
    expect(stepForErrors({ programId: 'x' })).toBe(2)
    expect(stepForErrors({ hscGpa: 'x', programId: 'x' })).toBe(1)
    expect(stepForErrors({ programId: 'x', email: 'x' })).toBe(0)
    expect(stepForErrors({ turnstileToken: 'x' })).toBe(2)
    expect(stepForErrors({})).toBe(2)
  })
  it('focuses the first invalid field in on-screen order', () => {
    expect(firstInvalid(0, { password: 'x', phone: 'x' })).toBe('phone')
    expect(firstInvalid(1, {})).toBeUndefined()
  })
})

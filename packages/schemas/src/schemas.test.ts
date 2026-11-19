import { describe, expect, it } from 'vitest'
import {
  bdPhone,
  candidateQuestion,
  examSection,
  forgotBody,
  loginBody,
  questionBody,
  registerBody,
  stateMessage,
} from './index'

describe('schemas', () => {
  it('normalizes BD phone numbers', () => {
    expect(bdPhone.parse('01712345678')).toBe('+8801712345678')
    expect(bdPhone.parse('+8801912345678')).toBe('+8801912345678')
    expect(bdPhone.parse('8801512345678')).toBe('+8801512345678')
    expect(bdPhone.safeParse('01212345678').success).toBe(false)
  })
  it('lowercases email on register', () => {
    const r = registerBody.parse({
      fullName: 'A B',
      email: ' X@Y.COM ',
      phone: '01712345678',
      programId: '0190a0b0-0000-7000-8000-000000000000',
      sscGpa: 5,
      hscGpa: 4.5,
      hscGroup: 'science',
      password: 'long-enough-pass',
    })
    expect(r.email).toBe('x@y.com')
  })
  it('accepts and omits turnstileToken on register / login / forgot', () => {
    const reg = {
      fullName: 'A B',
      email: 'x@y.com',
      phone: '01712345678',
      programId: '0190a0b0-0000-7000-8000-000000000000',
      sscGpa: 5,
      hscGpa: 4.5,
      hscGroup: 'science',
      password: 'long-enough-pass',
    }
    expect(registerBody.parse(reg).turnstileToken).toBeUndefined()
    expect(registerBody.parse({ ...reg, turnstileToken: 'tok' }).turnstileToken).toBe('tok')
    expect(loginBody.parse({ email: 'x@y.com', password: 'p' }).turnstileToken).toBeUndefined()
    expect(loginBody.parse({ email: 'x@y.com', password: 'p', turnstileToken: 'tok' }).turnstileToken).toBe('tok')
    expect(forgotBody.parse({ email: 'x@y.com' }).turnstileToken).toBeUndefined()
    expect(forgotBody.parse({ email: 'x@y.com', turnstileToken: 'tok' }).turnstileToken).toBe('tok')
    expect(forgotBody.safeParse({ email: 'x@y.com', turnstileToken: 'a'.repeat(2049) }).success).toBe(false)
  })
  it('rejects duplicate options', () => {
    const base = {
      sectionCode: 'MATH',
      departmentId: '0190a0b0-0000-7000-8000-000000000000',
      stem: 'What is 2+2?',
      correctIndex: 0,
      difficulty: 'easy',
    }
    expect(
      questionBody.safeParse({ ...base, options: [{ text: '4' }, { text: '4' }, { text: '5' }, { text: '6' }] })
        .success,
    ).toBe(false)
    expect(
      questionBody.safeParse({ ...base, options: [{ text: '4' }, { text: '3' }, { text: '5' }, { text: '6' }] })
        .success,
    ).toBe(true)
  })
  it('requires difficulty mix to add up', () => {
    expect(
      examSection.safeParse({ sectionCode: 'MATH', count: 10, difficultyMix: { easy: 3, medium: 4, hard: 2 } }).success,
    ).toBe(false)
    expect(
      examSection.safeParse({ sectionCode: 'MATH', count: 10, difficultyMix: { easy: 3, medium: 5, hard: 2 } }).success,
    ).toBe(true)
  })
  it('candidate question schema rejects key fields', () => {
    const q = {
      index: 0,
      qid: '0190a0b0-0000-7000-8000-000000000000',
      section: 'MATH',
      stem: 's',
      options: [],
      selected: null,
      flagged: false,
      imageUrl: null,
      imageMode: false,
    }
    expect(candidateQuestion.safeParse(q).success).toBe(true)
    expect(candidateQuestion.safeParse({ ...q, explanation: 'x' }).success).toBe(false)
    expect(
      candidateQuestion.safeParse({ ...q, options: [{ id: q.qid, label: 'A', text: 't', isCorrect: true }] }).success,
    ).toBe(false)
  })
  it('parses state messages', () => {
    expect(
      stateMessage.parse({ t: 'hb', seq: 1, clientTs: 1, focused: true, visible: true, fullscreen: false }).t,
    ).toBe('hb')
    expect(stateMessage.safeParse({ t: 'answer', seq: 0, qid: 'x' }).success).toBe(false)
  })
})

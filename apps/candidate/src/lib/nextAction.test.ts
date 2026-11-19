import { describe, expect, it } from 'vitest'
import type { CandidateExam } from '@diu/schemas'
import { journeyStep, nextAction, pickNextAction } from './nextAction'

const T = Date.parse('2026-12-01T10:00:00Z')
const iso = (ms: number) => new Date(ms).toISOString()
const SLOT = { id: 's1', startAt: iso(T + 3600_000), endAt: iso(T + 7200_000), location: null, full: false }
const exam = (o: Partial<CandidateExam> = {}): CandidateExam => ({
  id: 'e1',
  title: 'Admission test',
  status: 'published',
  regStartAt: iso(T - 86400_000),
  regEndAt: iso(T + 86400_000),
  durationMin: 54,
  totalQuestions: 50,
  securityProfile: 'REMOTE',
  webcamRequired: false,
  releaseAt: iso(T + 3 * 86400_000),
  slots: [SLOT],
  registration: null,
  session: null,
  resultAvailable: false,
  ...o,
})
const reg = { id: 'r1', slotId: 's1', status: 'confirmed', seat: null }

describe('nextAction', () => {
  it('asks an unverified candidate to verify first', () => {
    expect(nextAction(exam(), T, false)).toEqual({ kind: 'verify' })
    expect(nextAction(exam({ registration: reg }), T, false)).toEqual({ kind: 'verify' })
  })
  it('asks a verified, unregistered candidate to choose a slot while registration is open', () => {
    expect(nextAction(exam(), T, true)).toEqual({ kind: 'choose-slot', regEndAt: exam().regEndAt })
  })
  it('regEndAt is exclusive and regStartAt inclusive', () => {
    const e = exam()
    expect(nextAction(e, Date.parse(e.regEndAt) - 1, true).kind).toBe('choose-slot')
    expect(nextAction(e, Date.parse(e.regEndAt), true).kind).toBe('closed')
    expect(nextAction(e, Date.parse(e.regStartAt), true).kind).toBe('choose-slot')
    expect(nextAction(e, Date.parse(e.regStartAt) - 1, true).kind).toBe('closed')
  })
  it('counts down to the slot while it is not open', () => {
    expect(nextAction(exam({ registration: reg }), T, true)).toEqual({ kind: 'wait', startAt: SLOT.startAt })
  })
  it('slot start is inclusive: it opens at startAt', () => {
    const e = exam({ registration: reg })
    expect(nextAction(e, Date.parse(SLOT.startAt) - 1, true).kind).toBe('wait')
    expect(nextAction(e, Date.parse(SLOT.startAt), true)).toEqual({ kind: 'start', resume: false })
  })
  it('slot end is exclusive; a missed slot is closed', () => {
    const e = exam({ registration: reg })
    expect(nextAction(e, Date.parse(SLOT.endAt) - 1, true).kind).toBe('start')
    expect(nextAction(e, Date.parse(SLOT.endAt), true).kind).toBe('closed')
  })
  it('an active session resumes', () => {
    const session = { id: 'x', status: 'active', deadlineAt: SLOT.endAt, submittedAt: null }
    expect(nextAction(exam({ registration: reg, session }), Date.parse(SLOT.startAt) + 60_000, true)).toEqual({
      kind: 'start',
      resume: true,
    })
  })
  it('after submitting, shows the results date', () => {
    const session = { id: 'x', status: 'submitted', deadlineAt: SLOT.endAt, submittedAt: SLOT.startAt }
    expect(nextAction(exam({ registration: reg, session }), T + 4 * 3600_000, true)).toEqual({
      kind: 'results-date',
      releaseAt: exam().releaseAt,
    })
  })
  it('a published result wins over everything', () => {
    const session = { id: 'x', status: 'submitted', deadlineAt: SLOT.endAt, submittedAt: SLOT.startAt }
    expect(nextAction(exam({ registration: reg, session, resultAvailable: true }), T, false)).toEqual({
      kind: 'view-result',
    })
  })
})

describe('journeyStep', () => {
  it('maps to Register / Take the test / Result', () => {
    expect(journeyStep(exam())).toBe(0)
    expect(journeyStep(exam({ registration: reg }))).toBe(1)
    const active = { id: 'x', status: 'active', deadlineAt: SLOT.endAt, submittedAt: null }
    expect(journeyStep(exam({ registration: reg, session: active }))).toBe(1)
    expect(journeyStep(exam({ registration: reg, session: { ...active, status: 'submitted' } }))).toBe(2)
    expect(journeyStep(exam({ registration: reg, resultAvailable: true }))).toBe(3)
  })
})

describe('pickNextAction', () => {
  it('prefers an open slot on an older exam over a newer exam that is still waiting', () => {
    const older = exam({ id: 'a', registration: reg, slots: [{ ...SLOT, startAt: iso(T - 60_000) }] })
    const newer = exam({ id: 'b', registration: reg })
    expect(pickNextAction([newer, older], T, true)?.exam.id).toBe('a')
  })
  it('prefers choosing a slot over a newer submitted exam', () => {
    const submitted = exam({ id: 'b', registration: reg, session: { id: 's', status: 'submitted' } as never })
    expect(pickNextAction([submitted, exam({ id: 'a' })], T, true)?.exam.id).toBe('a')
  })
  it('returns null with no exams', () => {
    expect(pickNextAction([], T, true)).toBeNull()
  })
})

import type { CandidateExam } from '@diu/schemas'

/** What the candidate should do next for one exam (R-067). Half-open windows, same as the exam card: [start, end). */
export type NextAction =
  | { kind: 'verify' }
  | { kind: 'choose-slot'; regEndAt: string }
  | { kind: 'wait'; startAt: string }
  | { kind: 'start'; resume: boolean }
  | { kind: 'results-date'; releaseAt: string | null }
  | { kind: 'view-result' }
  | { kind: 'closed' }

export function nextAction(exam: CandidateExam, now: number, verified: boolean): NextAction {
  if (exam.resultAvailable) return { kind: 'view-result' }
  if (exam.session && exam.session.status !== 'active') return { kind: 'results-date', releaseAt: exam.releaseAt }
  if (!verified) return { kind: 'verify' }
  const slot = exam.slots.find((s) => s.id === exam.registration?.slotId)
  if (!slot) {
    const regOpen = now >= Date.parse(exam.regStartAt) && now < Date.parse(exam.regEndAt)
    return regOpen ? { kind: 'choose-slot', regEndAt: exam.regEndAt } : { kind: 'closed' }
  }
  if (now < Date.parse(slot.startAt)) return { kind: 'wait', startAt: slot.startAt }
  // Same gate as the Start button on the card: only while the slot window is open.
  return now < Date.parse(slot.endAt)
    ? { kind: 'start', resume: exam.session?.status === 'active' }
    : { kind: 'closed' }
}

/** Position in Register -> Take the test -> Result for the progress strip (3 = all done). */
export function journeyStep(exam: CandidateExam): number {
  if (exam.resultAvailable) return 3
  if (exam.session && exam.session.status !== 'active') return 2
  return exam.registration ? 1 : 0
}

export const JOURNEY_STEPS = [
  { id: 'register', label: 'Register' },
  { id: 'test', label: 'Take the test' },
  { id: 'result', label: 'Result' },
]

const URGENCY: Record<NextAction['kind'], number> = {
  start: 0,
  'choose-slot': 1,
  wait: 2,
  verify: 3,
  'view-result': 4,
  'results-date': 5,
  closed: 6,
}

/** The most urgent action across all of a candidate's exams (the list is newest-first, which says nothing about urgency). Stable for ties. */
export function pickNextAction(
  exams: CandidateExam[],
  now: number,
  verified: boolean,
): { exam: CandidateExam; act: NextAction } | null {
  let best: { exam: CandidateExam; act: NextAction } | null = null
  for (const exam of exams) {
    const act = nextAction(exam, now, verified)
    if (!best || URGENCY[act.kind] < URGENCY[best.act.kind]) best = { exam, act }
  }
  return best
}

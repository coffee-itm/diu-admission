import type { QuestionStatus } from './constants'

// Question workflow (F-QB-02): draft → submitted → dept_approved → approved; changes_requested back to the author,
// rejected from either review stage; approved → retired.

export const QUESTION_ACTIONS = [
  'submit',
  'dept_approve',
  'dept_changes',
  'dept_reject',
  'dean_approve',
  'dean_changes',
  'dean_reject',
  'retire',
] as const
export type QuestionAction = (typeof QUESTION_ACTIONS)[number]

const TRANSITIONS: Record<QuestionAction, { from: readonly QuestionStatus[]; to: QuestionStatus }> = {
  submit: { from: ['draft', 'changes_requested'], to: 'submitted' },
  dept_approve: { from: ['submitted'], to: 'dept_approved' },
  dept_changes: { from: ['submitted'], to: 'changes_requested' },
  dept_reject: { from: ['submitted'], to: 'rejected' },
  dean_approve: { from: ['dept_approved'], to: 'approved' },
  dean_changes: { from: ['dept_approved'], to: 'changes_requested' },
  dean_reject: { from: ['dept_approved'], to: 'rejected' },
  retire: { from: ['approved'], to: 'retired' },
}

export function nextQuestionStatus(from: QuestionStatus, action: QuestionAction): QuestionStatus | null {
  const t = TRANSITIONS[action]
  return t.from.includes(from) ? t.to : null
}

/** Review decision + stage → workflow action. */
export function reviewAction(
  stage: 'dept' | 'dean',
  decision: 'approve' | 'changes_requested' | 'reject',
): QuestionAction {
  const d = decision === 'approve' ? 'approve' : decision === 'reject' ? 'reject' : 'changes'
  return `${stage}_${d}` as QuestionAction
}

export function stageFor(status: QuestionStatus): 'dept' | 'dean' | null {
  return status === 'submitted' ? 'dept' : status === 'dept_approved' ? 'dean' : null
}

/** Only these statuses may be edited in place; approved questions are immutable (F-QB-04). */
export const EDITABLE_STATUSES: readonly QuestionStatus[] = ['draft', 'changes_requested']

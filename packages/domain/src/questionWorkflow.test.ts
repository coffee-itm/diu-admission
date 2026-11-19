import { describe, expect, it } from 'vitest'
import { QUESTION_STATUSES } from './constants'
import { EDITABLE_STATUSES, nextQuestionStatus, QUESTION_ACTIONS, reviewAction, stageFor } from './questionWorkflow'

const ALLOWED: Record<string, Record<string, string>> = {
  submit: { draft: 'submitted', changes_requested: 'submitted' },
  dept_approve: { submitted: 'dept_approved' },
  dept_changes: { submitted: 'changes_requested' },
  dept_reject: { submitted: 'rejected' },
  dean_approve: { dept_approved: 'approved' },
  dean_changes: { dept_approved: 'changes_requested' },
  dean_reject: { dept_approved: 'rejected' },
  retire: { approved: 'retired' },
}

describe('question transition table (every status × action)', () => {
  for (const action of QUESTION_ACTIONS) {
    for (const status of QUESTION_STATUSES) {
      const expected = ALLOWED[action]![status] ?? null
      it(`${status} --${action}--> ${expected ?? 'forbidden'}`, () => {
        expect(nextQuestionStatus(status, action)).toBe(expected)
      })
    }
  }
  it('maps reviews to actions and stages', () => {
    expect(reviewAction('dept', 'approve')).toBe('dept_approve')
    expect(reviewAction('dean', 'changes_requested')).toBe('dean_changes')
    expect(reviewAction('dean', 'reject')).toBe('dean_reject')
    expect(stageFor('submitted')).toBe('dept')
    expect(stageFor('dept_approved')).toBe('dean')
    expect(stageFor('approved')).toBeNull()
    expect(EDITABLE_STATUSES).toEqual(['draft', 'changes_requested'])
  })
})

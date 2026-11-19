import { beforeEach, describe, expect, it } from 'vitest'
import { onServer } from './engine'
import { useExam } from './store'

describe('onServer end-of-life messages (D-12)', () => {
  beforeEach(() => useExam.getState().reset())

  it('keeps submitted when a SESSION_TERMINATED error frame follows', () => {
    onServer({ t: 'submitted', reason: 'submitted' })
    onServer({ t: 'error', code: 'SESSION_TERMINATED', message: 'This exam session has ended' })
    expect(useExam.getState().ended).toEqual({ kind: 'submitted' })
  })

  it('keeps the staff terminate reason when an error frame follows', () => {
    onServer({ t: 'terminated', reason: 'Terminated by staff: cheating' })
    onServer({ t: 'error', code: 'SESSION_TERMINATED', message: 'This exam session has ended' })
    expect(useExam.getState().ended).toEqual({ kind: 'terminated', reason: 'Terminated by staff: cheating' })
  })
})

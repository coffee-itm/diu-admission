import { describe, expect, it } from 'vitest'
import { computeDeadline, effectiveExamStatus, isSlotOpen, lastSlotEnd } from './examLifecycle'

const d = (s: string) => new Date(`2026-12-01T${s}:00Z`)
const slots = [
  { startAt: d('09:00'), endAt: d('10:00') },
  { startAt: d('14:00'), endAt: d('15:00') },
]

describe('exam lifecycle', () => {
  it('scheduled → live at the first slot start', () => {
    expect(effectiveExamStatus('scheduled', slots, d('08:59'))).toBe('scheduled')
    expect(effectiveExamStatus('scheduled', slots, d('09:00'))).toBe('live')
    expect(effectiveExamStatus('live', slots, d('16:00'))).toBe('live')
    expect(effectiveExamStatus('draft', slots, d('09:30'))).toBe('draft')
    expect(effectiveExamStatus('scheduled', [], d('09:30'))).toBe('scheduled')
  })
  it('last slot end and slot window', () => {
    expect(lastSlotEnd(slots)).toEqual(d('15:00'))
    expect(lastSlotEnd([])).toBeNull()
    expect(isSlotOpen(slots[0]!, d('09:00'))).toBe(true)
    expect(isSlotOpen(slots[0]!, d('10:00'))).toBe(false)
  })
  it('deadline never passes the slot end', () => {
    expect(computeDeadline(d('09:00'), 54, d('10:00'))).toEqual(d('09:54'))
    expect(computeDeadline(d('09:30'), 54, d('10:00'))).toEqual(d('10:00'))
  })
})

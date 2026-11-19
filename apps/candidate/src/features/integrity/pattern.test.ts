import { describe, expect, it } from 'vitest'
import { bitsFromLuma, decodePattern, GRID, patternBits } from './pattern'

const rotate = (b: Array<0 | 1>) =>
  Array.from({ length: GRID * GRID }, (_, i) => b[(GRID - 1 - (i % GRID)) * GRID + Math.floor(i / GRID)]!)

describe('per-session pixel pattern (#19)', () => {
  const id = '01a1eed2-bf92-7771-a58a-0b60f03c377e'
  it('round-trips the last 8 hex digits of the session id', () => {
    const bits = patternBits(id)
    expect(bits).toHaveLength(36)
    expect(decodePattern(bits)).toBe('f03c377e')
  })
  it('differs between sessions', () => {
    expect(patternBits(id)).not.toEqual(patternBits('01a1eed2-bf92-7771-a58a-0b60f03c377f'))
  })
  it('decodes rotated screenshots (90/180/270°)', () => {
    let b = patternBits(id)
    for (let r = 0; r < 3; r++) {
      b = rotate(b)
      expect(decodePattern(b)).toBe('f03c377e')
    }
  })
  it('rejects noise without valid sync corners', () => {
    expect(decodePattern(Array(36).fill(0))).toBeNull()
    expect(decodePattern([1, 0])).toBeNull()
  })
  it('reads bits back from faint luminance samples (2.5 % ink on white, after contrast boost)', () => {
    const luma = patternBits(id).map((b) => (b ? 255 * 0.975 : 255))
    expect(decodePattern(bitsFromLuma(luma))).toBe('f03c377e')
  })
})

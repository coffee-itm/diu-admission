import { describe, expect, it } from 'vitest'
import { ProctorAnalyzer, type ProctorFlag } from './proctor'

const face = (noseX = 0.5) => ({
  keypoints: [
    { x: 0.4, y: 0.4 },
    { x: 0.6, y: 0.4 },
    { x: noseX, y: 0.5 },
  ],
})

function run(frames: Array<{ faces: ReturnType<typeof face>[]; phones?: number[]; error?: string }>, stepMs = 500) {
  const flags: Array<[ProctorFlag, Record<string, unknown>]> = []
  const a = new ProctorAnalyzer((f, d) => flags.push([f, d]))
  frames.forEach((f, i) => a.push({ phones: [], ...f }, 1_000_000 + i * stepMs))
  return flags
}

describe('ProctorAnalyzer (§12.6, detector #15)', () => {
  it('no face for more than 5 s → one no_face flag', () => {
    const flags = run(Array.from({ length: 13 }, () => ({ faces: [] })))
    expect(flags).toEqual([['no_face', { seconds: 6 }]])
  })
  it('a face resets the no-face timer', () => {
    const frames = [
      ...Array.from({ length: 10 }, () => ({ faces: [] })),
      { faces: [face()] },
      ...Array.from({ length: 10 }, () => ({ faces: [] })),
    ]
    expect(run(frames)).toEqual([])
  })
  it('two faces → multi_face, throttled to once per 10 s', () => {
    const flags = run(Array.from({ length: 30 }, () => ({ faces: [face(), face()] })))
    expect(flags.filter((f) => f[0] === 'multi_face')).toHaveLength(2) // t=0 and t=10 s
  })
  it('head turned for more than 3 s → looking_away', () => {
    const flags = run(Array.from({ length: 9 }, () => ({ faces: [face(0.75)] })))
    expect(flags.map((f) => f[0])).toEqual(['looking_away'])
  })
  it('phone detection → phone flag with score', () => {
    expect(run([{ faces: [face()], phones: [0.812] }])).toEqual([['phone', { score: 0.81 }]])
  })
  it('failed frames are ignored, never a false no_face', () => {
    expect(run(Array.from({ length: 20 }, () => ({ faces: [], error: 'timestamp' })))).toEqual([])
  })
})

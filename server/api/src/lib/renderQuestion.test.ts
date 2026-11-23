import { describe, expect, it } from 'vitest'
import {
  ByteLru,
  CONTENT_CACHE_BYTES,
  TILE_CACHE_BYTES,
  cacheStats,
  contentSvg,
  renderQuestionPng,
  setCacheBudgets,
  watermarkTile,
} from './renderQuestion'

const opts = [
  { label: 'A', text: 'Venus' },
  { label: 'B', text: 'Mars, due to iron oxide on its surface' },
  { label: 'C', text: 'Jupiter' },
  { label: 'D', text: 'Saturn' },
]
const q = (stem: string, watermark = 'C-ABC123 · S-DEF456', dark = false) => ({
  stem,
  options: opts,
  watermark,
  dark,
})
const time = async (f: () => Promise<unknown>) => {
  const t = performance.now()
  await f()
  return performance.now() - t
}

describe('renderQuestionPng', () => {
  it('returns a PNG, 900 px wide', async () => {
    const png = await renderQuestionPng(q('Which planet is the Red Planet?'))
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    expect(png.readUInt32BE(16)).toBe(900) // IHDR width
    expect(png.readUInt32BE(20)).toBeGreaterThan(100)
  })

  it('reuses the content layout: the second layout is a cache hit and much faster', async () => {
    await renderQuestionPng(q('warm-up the layout engine and fonts'))
    const stem =
      'A farmer has a rectangular field twice as long as it is wide; its perimeter is 360 metres. How much wire?'
    const before = cacheStats()
    const miss = await time(() => contentSvg(stem, opts, false))
    const hit = await time(() => contentSvg(stem, opts, false))
    const after = cacheStats()
    expect(after.contentMisses - before.contentMisses).toBe(1)
    expect(after.contentHits - before.contentHits).toBe(1)
    expect(miss / hit).toBeGreaterThanOrEqual(3)
    // A different watermark reuses the layout (it is composed on top, not part of the cached SVG).
    await renderQuestionPng(q(stem, 'C-OTHER1 · S-OTHER2'))
    expect(cacheStats().contentHits - after.contentHits).toBe(1)
  })

  it('is deterministic and the watermark changes the bytes', async () => {
    const a = await renderQuestionPng(q('Deterministic?'))
    const b = await renderQuestionPng(q('Deterministic?'))
    const c = await renderQuestionPng(q('Deterministic?', 'C-ZZZZZZ · S-YYYYYY'))
    const d = await renderQuestionPng(q('Deterministic?', 'C-ABC123 · S-DEF456', true))
    expect(a.equals(b)).toBe(true)
    expect(a.equals(c)).toBe(false)
    expect(a.equals(d)).toBe(false)
  })
})

describe('cache memory budget', () => {
  it('ByteLru evicts the oldest entries to stay within its byte budget (newest always kept)', () => {
    const c = new ByteLru<string>(1000)
    for (let i = 0; i < 50; i++) c.set(`k${i}`, 'v', 300)
    expect(c.bytes).toBeLessThanOrEqual(1000)
    expect(c.size).toBe(3)
    expect(c.get('k49')).toBe('v')
    expect(c.get('k0')).toBeUndefined()
    c.set('big', 'v', 5000) // larger than the whole budget: kept alone, everything else evicted
    expect(c.size).toBe(1)
    // Late accounting (a pending promise that resolves) counts too, and a replaced entry is ignored.
    const d = new ByteLru<object>(1000)
    const a = {}
    d.set('a', a)
    d.account('a', a, 900)
    d.set('b', {})
    d.account('b', d.get('b')!, 200)
    expect(d.get('a')).toBeUndefined()
    expect(d.bytes).toBe(200)
    d.account('a', a, 10_000) // evicted: ignored
    expect(d.bytes).toBe(200)
  })

  it('the layout cache stays within its byte budget after many distinct permutations', async () => {
    const stem = 'Which of the following statements about the thermodynamic limits of heat engines is correct? '.repeat(
      3,
    )
    const fill = async (n: number) => {
      for (let i = 0; i < n; i++) {
        // Distinct stems/option texts, as every candidate gets their own option order.
        await contentSvg(
          stem + i,
          [...opts].reverse().map((o) => ({ ...o, text: o.text + i })),
          i % 2 === 0,
        )
      }
    }
    await fill(40)
    const one = cacheStats().contentBytes / cacheStats().contentSize
    expect(one).toBeGreaterThan(1000) // counted by real size, not as "1 entry"
    expect(cacheStats().contentBytes).toBeLessThanOrEqual(CONTENT_CACHE_BYTES)
    // A tight budget (about 8 entries) is honoured however many distinct entries pass through.
    const budget = Math.floor(one * 8)
    setCacheBudgets(budget)
    try {
      await fill(120)
      const s = cacheStats()
      expect(s.contentBytes).toBeLessThanOrEqual(budget)
      expect(s.contentSize).toBeLessThanOrEqual(9)
      expect(s.contentSize).toBeGreaterThanOrEqual(2)
    } finally {
      setCacheBudgets(CONTENT_CACHE_BYTES, TILE_CACHE_BYTES)
    }
  }, 60_000)

  it('stores the watermark tile flat and prefixes its ids so they cannot collide with the layout SVG', async () => {
    const tile = (await watermarkTile('C-IDS001 · S-IDS002', false)).toString('utf8')
    expect(Buffer.isBuffer(await watermarkTile('C-IDS001 · S-IDS002', false))).toBe(true)
    expect(tile.length).toBeGreaterThan(0)
    expect(tile).not.toMatch(/\bid="(?!wm-)/)
    expect(tile).not.toMatch(/url\(#(?!wm-)/)
    expect(tile).not.toMatch(/href="#(?!wm-)/)
  })
})

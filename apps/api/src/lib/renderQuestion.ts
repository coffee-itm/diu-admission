import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { renderAsync } from '@resvg/resvg-js'
import satori from 'satori'

// render_mode = image (§11.2, R-047): stem + options rendered server-side with the watermark baked in, so the text
// never reaches the DOM or the JSON. PNG output (WebP would need another native dependency).
const require = createRequire(import.meta.url)
let fonts: Array<{ name: string; data: Buffer; weight: 400 | 600; style: 'normal' }> | null = null
function loadFonts() {
  fonts ??= [
    {
      name: 'Inter',
      data: readFileSync(require.resolve('@fontsource/inter/files/inter-latin-400-normal.woff')),
      weight: 400,
      style: 'normal',
    },
    {
      name: 'Inter',
      data: readFileSync(require.resolve('@fontsource/inter/files/inter-latin-600-normal.woff')),
      weight: 600,
      style: 'normal',
    },
  ]
  return fonts
}

type El = { type: string; props: Record<string, unknown> }
const h = (type: string, style: Record<string, unknown>, children?: unknown): El => ({
  type,
  props: { style, children },
})

type Option = { label: string; text: string }
const WIDTH = 900
const TILE_W = 300
const TILE_H = 90

/**
 * Insertion-ordered LRU bounded by total bytes (not entry count): a hit re-inserts the key, eviction drops the oldest
 * until the total is within budget (the newest entry always stays). Holds promises so concurrent misses share one
 * render; an entry costs 0 bytes until `account` is told its resolved size.
 */
export class ByteLru<V> {
  private m = new Map<string, { v: V; bytes: number }>()
  private total = 0
  constructor(private maxBytes: number) {}
  get(k: string) {
    const e = this.m.get(k)
    if (e) {
      this.m.delete(k)
      this.m.set(k, e)
    }
    return e?.v
  }
  set(k: string, v: V, bytes = 0) {
    this.delete(k)
    this.m.set(k, { v, bytes })
    this.total += bytes
    this.evict()
  }
  /** Records the size of an entry that resolved after `set` (no-op if it was evicted or replaced meanwhile). */
  account(k: string, v: V, bytes: number) {
    const e = this.m.get(k)
    if (!e || e.v !== v) return
    this.total += bytes - e.bytes
    e.bytes = bytes
    this.evict()
  }
  delete(k: string) {
    const e = this.m.get(k)
    if (e) this.total -= e.bytes
    this.m.delete(k)
  }
  /** Changes the budget (tests) and evicts down to it. */
  resize(maxBytes: number) {
    this.maxBytes = maxBytes
    this.evict()
  }
  private evict() {
    while (this.total > this.maxBytes && this.m.size > 1) this.delete(this.m.keys().next().value!)
  }
  get size() {
    return this.m.size
  }
  get bytes() {
    return this.total
  }
}

// Each worker thread holds its own caches. SVG text is stored flat (a UTF-8 Buffer): Satori returns a string that V8
// keeps as an unflattened rope (~680 KB of heap per layout vs ~160 KB flat), and options are permuted per candidate so
// a 50-question exam can touch thousands of distinct keys. Budgets per worker: 32 MB of layouts + 16 MB of tiles.
export const CONTENT_CACHE_BYTES = 32 * 1024 * 1024
export const TILE_CACHE_BYTES = 16 * 1024 * 1024
const ENTRY_OVERHEAD = 256 // key + map entry + wrapper objects, so tiny entries can't dodge the budget
const contentCache = new ByteLru<Promise<{ svg: Buffer; height: number }>>(CONTENT_CACHE_BYTES)
const tileCache = new ByteLru<Promise<Buffer>>(TILE_CACHE_BYTES)
const stats = { contentHits: 0, contentMisses: 0, tileHits: 0, tileMisses: 0 }
/** Test hook: changes the per-worker cache budgets. */
export const setCacheBudgets = (contentBytes: number, tileBytes = TILE_CACHE_BYTES) => (
  contentCache.resize(contentBytes),
  tileCache.resize(tileBytes)
)
/** Cache counters, for tests and diagnostics. */
export const cacheStats = () => ({
  ...stats,
  contentSize: contentCache.size,
  tileSize: tileCache.size,
  contentBytes: contentCache.bytes,
  tileBytes: tileCache.bytes,
})

const cached = <V>(
  c: ByteLru<Promise<V>>,
  key: string,
  hit: () => void,
  miss: () => void,
  make: () => Promise<V>,
  sizeOf: (v: V) => number,
) => {
  let p = c.get(key)
  if (p) return (hit(), p)
  miss()
  p = make()
  c.set(key, p)
  const entry = p
  entry.then(
    (v) => c.account(key, entry, sizeOf(v) + ENTRY_OVERHEAD),
    () => c.delete(key),
  )
  return p
}

/** Satori SVG of the question text with a transparent background (the layout cost: ~86 ms), plus its height. */
/** Exported for tests. */
export function contentSvg(stem: string, options: Option[], dark: boolean) {
  const key = createHash('sha256')
    .update(JSON.stringify([stem, options, dark]))
    .digest('hex')
  return cached(
    contentCache,
    key,
    () => stats.contentHits++,
    () => stats.contentMisses++,
    async () => {
      const fg = dark ? '#e5e7eb' : '#0f172a'
      const border = dark ? '#334155' : '#cbd5e1'
      const tree = h(
        'div',
        { width: WIDTH, display: 'flex', flexDirection: 'column', color: fg, fontFamily: 'Inter', padding: 32 },
        [
          h('div', { fontSize: 24, lineHeight: 1.5, marginBottom: 24, display: 'flex', whiteSpace: 'pre-wrap' }, stem),
          ...options.map((o) =>
            h(
              'div',
              {
                display: 'flex',
                alignItems: 'center',
                border: `1px solid ${border}`,
                borderRadius: 10,
                padding: '14px 18px',
                marginBottom: 12,
                fontSize: 20,
              },
              [
                h(
                  'div',
                  {
                    width: 36,
                    height: 36,
                    borderRadius: 18,
                    border: `1px solid ${border}`,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontWeight: 600,
                    marginRight: 16,
                  },
                  o.label,
                ),
                h('div', { display: 'flex', flex: 1 }, o.text),
              ],
            ),
          ),
        ],
      )
      const height = 140 + Math.ceil(stem.length / 60) * 36 + options.length * 76
      const svg = await satori(tree as unknown as Parameters<typeof satori>[0], {
        width: WIDTH,
        height,
        fonts: loadFonts(),
      })
      return { svg: Buffer.from(svg, 'utf8'), height }
    },
    (v) => v.svg.length,
  )
}

/** Exported for tests. Satori SVG of one watermark tile, reduced to its inner markup so it can fill a `<pattern>` (~2 ms). */
export function watermarkTile(text: string, dark: boolean) {
  return cached(
    tileCache,
    JSON.stringify([text, dark]),
    () => stats.tileHits++,
    () => stats.tileMisses++,
    async () => {
      const tile = h(
        'div',
        {
          fontSize: 14,
          color: dark ? 'rgba(255,255,255,0.07)' : 'rgba(15,23,42,0.07)',
          width: TILE_W,
          height: TILE_H,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        },
        text,
      )
      const svg = await satori(tile as unknown as Parameters<typeof satori>[0], {
        width: TILE_W,
        height: TILE_H,
        fonts: loadFonts(),
      })
      // Prefix every id (and reference to one) so the tile can't collide with the content SVG's own Satori ids.
      const inner = svg
        .replace(/^<svg[^>]*>/, '')
        .replace(/<\/svg>\s*$/, '')
        .replace(/\bid="/g, 'id="wm-')
        .replace(/url\(#/g, 'url(#wm-')
        .replace(/href="#/g, 'href="#wm-')
      return Buffer.from(inner, 'utf8')
    },
    (v) => v.length,
  )
}

export async function renderQuestionPng(q: { stem: string; options: Option[]; watermark: string; dark?: boolean }) {
  const dark = !!q.dark
  const [content, tile] = await Promise.all([contentSvg(q.stem, q.options, dark), watermarkTile(q.watermark, dark)])
  const bg = dark ? '#0f172a' : '#ffffff'
  // Background, then the rotated watermark (7 % ink, tiled), then the text on top. Tiles are `<use>`d on a rotated
  // grid rather than a rotated `<pattern>`: Resvg resamples a rotated pattern per pixel (~30 ms), vector tiles are ~free.
  const uses: string[] = []
  const rad = (24 * Math.PI) / 180
  const [cos, sin] = [Math.cos(rad), Math.sin(rad)]
  // Page corners mapped back through rotate(-24deg) give the grid range that covers the page.
  const corners = [
    [0, 0],
    [WIDTH, 0],
    [0, content.height],
    [WIDTH, content.height],
  ].map(([x, y]) => [x! * cos - y! * sin, x! * sin + y! * cos])
  const xs = corners.map((c) => c[0]!)
  const ys = corners.map((c) => c[1]!)
  for (let y = Math.floor(Math.min(...ys) / TILE_H) * TILE_H; y < Math.max(...ys); y += TILE_H)
    for (let x = Math.floor(Math.min(...xs) / TILE_W) * TILE_W; x < Math.max(...xs); x += TILE_W)
      uses.push(`<use href="#wm" x="${x}" y="${y}"/>`)
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${content.height}" viewBox="0 0 ${WIDTH} ${content.height}">` +
    `<defs><g id="wm">${tile.toString('utf8')}</g></defs>` +
    `<rect width="${WIDTH}" height="${content.height}" fill="${bg}"/>` +
    `<g transform="rotate(-24)">${uses.join('')}</g>` +
    content.svg.toString('utf8') +
    `</svg>`
  return (await renderAsync(svg, { fitTo: { mode: 'width', value: WIDTH }, font: { loadSystemFonts: false } })).asPng()
}

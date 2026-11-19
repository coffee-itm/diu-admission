/**
 * Detector #19, invisible half: a per-session pixel pattern tiled over the question at ~2.5 % opacity. A leaked
 * screenshot is traced by boosting its contrast and reading one 6×6 tile.
 *
 * Layout (row-major, 36 cells): the 4 corners are sync cells TL=1, TR=1, BL=1, BR=0. The single 0 makes all four
 * rotations distinguishable. The other 32 cells carry the last 8 hex digits of the session id (32 bits, MSB first),
 * a superset of the visible watermark's "S-" code (its last 6), so both halves agree.
 */
export const GRID = 6
const CORNERS: Record<number, 0 | 1> = { 0: 1, 5: 1, 30: 1, 35: 0 }

export function sessionBitsSource(sessionId: string) {
  const hex = sessionId
    .replace(/[^0-9a-f]/gi, '')
    .slice(-8)
    .toLowerCase()
  if (hex.length !== 8) throw new Error('session id needs at least 8 hex digits')
  return hex
}

/** 36 bits (0/1), row-major, for a session id. */
export function patternBits(sessionId: string): Array<0 | 1> {
  const n = parseInt(sessionBitsSource(sessionId), 16)
  const data = Array.from({ length: 32 }, (_, i) => ((n >>> (31 - i)) & 1) as 0 | 1)
  const out: Array<0 | 1> = []
  for (let c = 0; c < GRID * GRID; c++) out.push(c in CORNERS ? CORNERS[c]! : data.shift()!)
  return out
}

/**
 * Inverse of `patternBits`: tries all 4 rotations (a screenshot may be rotated) and returns the 8 hex digits, or
 * null when no rotation has valid sync corners.
 */
export function decodePattern(bits: ReadonlyArray<0 | 1>): string | null {
  if (bits.length !== GRID * GRID) return null
  let grid = bits.slice()
  for (let r = 0; r < 4; r++) {
    if (Object.entries(CORNERS).every(([i, v]) => grid[Number(i)] === v)) {
      const data = grid.filter((_, i) => !(i in CORNERS))
      const n = data.reduce<number>((acc, b) => acc * 2 + b, 0)
      return n.toString(16).padStart(8, '0')
    }
    // rotate 90° clockwise
    grid = Array.from({ length: GRID * GRID }, (_, i) => {
      const row = Math.floor(i / GRID)
      const col = i % GRID
      return grid[(GRID - 1 - col) * GRID + row]!
    })
  }
  return null
}

/** Reads a tile from luminance samples (e.g. a contrast-boosted screenshot): darker than the midpoint = 1. */
export function bitsFromLuma(luma: ReadonlyArray<number>): Array<0 | 1> {
  const mid = (Math.min(...luma) + Math.max(...luma)) / 2
  return luma.map((l) => (l < mid ? 1 : 0))
}

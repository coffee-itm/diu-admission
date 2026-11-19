import { describe, expect, it } from 'vitest'
import primitivesCss from './primitives.css?raw'
import modesCss from './modes.css?raw'
import semanticCss from './semantic.css?raw'
import institutionalCss from './themes/institutional.css?raw'

// Contrast gate (R-066): every semantic foreground/background pair the components use must reach WCAG AA, in both modes
// and both styles. Pure CSS parsing + colour maths, no dependencies. A failure here fails `pnpm test`.
type Mode = 'light' | 'dark'
type Style = 'modern' | 'institutional'

function block(css: string, selector: string): Record<string, string> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const out: Record<string, string> = {}
  let found = false
  const re = /([^{}]+)\{([^{}]*)\}/g
  for (let m = re.exec(stripped); m; m = re.exec(stripped)) {
    const sels = m[1]!.split(',').map((s) => s.trim().replace(/"/g, "'"))
    if (!sels.includes(selector)) continue
    found = true
    for (const d of m[2]!.split(';')) {
      const i = d.indexOf(':')
      if (i > 0) out[d.slice(0, i).trim()] = d.slice(i + 1).trim()
    }
  }
  if (!found) throw new Error(`no rule for ${selector}: the contrast gate would silently skip it`)
  return out
}

/** Cascade in specificity order (`:root` and `[data-style]` are 0,1,0; the dark selectors 0,2,0), then source order. */
function tokens(mode: Mode, style: Style): Record<string, string> {
  const layers: Array<Record<string, string>> = [block(primitivesCss, ':root'), block(semanticCss, ':root')]
  if (style === 'institutional') layers.push(block(institutionalCss, "[data-style='institutional']"))
  if (mode === 'dark') {
    layers.push(block(modesCss, ":root[data-theme='dark']"))
    if (style === 'institutional')
      layers.push(block(institutionalCss, "[data-style='institutional'][data-theme='dark']"))
  }
  return Object.assign({}, ...layers)
}

function resolve(vars: Record<string, string>, name: string): string {
  let v = vars[`--${name}`]
  for (let i = 0; v && i < 8; i++) {
    const ref = v.match(/^var\(--([\w-]+)\)$/)
    if (!ref) return v
    v = vars[`--${ref[1]}`]
  }
  throw new Error(`cannot resolve --${name}`)
}

/** oklch(L% C H) -> clamped linear sRGB (Ottosson's OKLab matrices). */
function linearRgb(value: string): [number, number, number] {
  const m = value.match(/^oklch\(\s*([\d.]+)(%?)\s+([\d.]+)\s+([\d.]+)\s*\)$/)
  if (!m) throw new Error(`unsupported colour ${value}`)
  const L = Number(m[1]) / (m[2] ? 100 : 1)
  const C = Number(m[3])
  const h = (Number(m[4]) * Math.PI) / 180
  const a = C * Math.cos(h)
  const b = C * Math.sin(h)
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
  const mm = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3
  const c = (x: number) => Math.min(1, Math.max(0, x))
  return [
    c(4.0767416621 * l - 3.3077115913 * mm + 0.2309699292 * s),
    c(-1.2684380046 * l + 2.6097574011 * mm - 0.3413193965 * s),
    c(-0.0041960863 * l - 0.7034186147 * mm + 1.707614701 * s),
  ]
}
const luminance = ([r, g, b]: [number, number, number]) => 0.2126 * r + 0.7152 * g + 0.0722 * b
export function ratio(fg: string, bg: string) {
  const [a, b] = [luminance(linearRgb(fg)), luminance(linearRgb(bg))]
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
}

/** [foreground token, background token, minimum ratio]. Text pairs need 4.5; focus ring (non-text) 3. */
const PAIRS: Array<[string, string, number]> = [
  ...(['background', 'surface', 'surface-raised', 'surface-sunken', 'muted'] as const).map(
    (bg): [string, string, number] => ['foreground', bg, 4.5],
  ),
  ...(['background', 'surface', 'surface-raised', 'surface-sunken', 'muted'] as const).map(
    (bg): [string, string, number] => ['muted-foreground', bg, 4.5],
  ),
  ['primary-foreground', 'primary', 4.5], // Button primary
  ['primary-foreground', 'primary-hover', 4.5], // Button primary hover
  ['primary', 'background', 4.5], // Button link, links
  ['primary', 'surface', 4.5],
  ['primary-soft-foreground', 'primary-soft', 4.5], // Button soft, Badge primary, Alert info
  ['accent', 'background', 4.5],
  ['accent', 'surface', 4.5],
  ['success', 'surface', 4.5], // Stat tone
  ['success', 'success-soft', 4.5], // Badge, Alert
  ['warning', 'surface', 4.5],
  ['warning', 'warning-soft', 4.5],
  ['danger', 'surface', 4.5], // Field error
  ['danger', 'danger-soft', 4.5],
  ['danger-foreground', 'danger', 4.5], // Button danger
  ['on-brand', 'brand-navy', 4.5], // landing bands
  ['brand-green', 'brand-navy', 3], // check-mark icons on navy (decorative, never body text)
  ['ring', 'background', 3],
  ['ring', 'surface', 3],
]

describe('semantic colour contrast', () => {
  it('computes known ratios correctly', () => {
    expect(ratio('oklch(100% 0 0)', 'oklch(0% 0 0)')).toBeCloseTo(21, 0)
    expect(ratio('oklch(100% 0 0)', 'oklch(100% 0 0)')).toBeCloseTo(1, 5)
    // mid grey (#777 ~ oklch 56.9%) against white is ~4.48 : 1
    expect(ratio('oklch(56.9% 0 0)', 'oklch(100% 0 0)')).toBeGreaterThan(4.3)
    expect(ratio('oklch(56.9% 0 0)', 'oklch(100% 0 0)')).toBeLessThan(4.7)
  })
  for (const style of ['modern', 'institutional'] as const)
    for (const mode of ['light', 'dark'] as const)
      it(`${style} / ${mode}: every pair meets its minimum`, () => {
        const vars = tokens(mode, style)
        const failures = PAIRS.flatMap(([fg, bg, min]) => {
          const r = ratio(resolve(vars, fg), resolve(vars, bg))
          return r + 1e-9 >= min ? [] : [`${fg} on ${bg}: ${r.toFixed(2)} < ${min}`]
        })
        expect(failures).toEqual([])
      })
})

// Prerenders the landing page into dist/index.html (slow-network LCP, R-062). Runs after the client and SSR builds.
// dist/app.html keeps the empty shell: Caddy serves it for every other route (infra/caddy/Caddyfile).
import { copyFileSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const index = join(root, 'dist/index.html')
const marker = '<div id="root"></div>'
const shell = readFileSync(index, 'utf8')
if (!shell.includes(marker)) throw new Error(`prerender: ${marker} not found in dist/index.html`)
copyFileSync(index, join(root, 'dist/app.html'))
const { render, HERO_SRCSET, HERO_SIZES } = await import(pathToFileURL(join(root, 'dist-ssr/prerender.js')).href)
const html = render()
if (!html.includes('<h1')) throw new Error('prerender: rendered HTML has no <h1>')
// The hero photo is the LCP element on `/`: preload it from index.html only, so app.html routes never fetch it.
const preload = `<link rel="preload" as="image" imagesrcset="${HERO_SRCSET}" imagesizes="${HERO_SIZES}" fetchpriority="high" />`
// The landing headline swaps from the fallback face to Manrope when it arrives: a layout shift (R-070). Preloading the
// Manrope latin subset (same origin, so the CSP's `font-src 'self'` allows it) is the best CLS/LCP trade measured; Inter is
// deliberately not preloaded (it cost more LCP than the CLS it saved). Numbers: docs/design/delivery-report.md. Only `/`.
const fonts = readdirSync(join(root, 'dist/assets'))
  .filter((f) => /^manrope-latin-wght-normal-.+\.woff2$/.test(f))
  .map((f) => `<link rel="preload" as="font" type="font/woff2" href="/assets/${f}" crossorigin />`)
if (fonts.length !== 1) throw new Error(`prerender: expected the Manrope latin subset, found ${fonts.length}`)
if (!shell.includes('</head>')) throw new Error('prerender: </head> not found in dist/index.html')
writeFileSync(
  index,
  shell
    .replace('</head>', () => `${preload}${fonts.join('')}</head>`)
    .replace(marker, () => `<div id="root">${html}</div>`),
)
rmSync(join(root, 'dist-ssr'), { recursive: true, force: true })
console.log(`prerendered / (${html.length} bytes); dist/app.html = empty shell`)

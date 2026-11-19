// Prerenders the landing page into dist/index.html (slow-network LCP, R-062). Runs after the client and SSR builds.
// dist/app.html keeps the empty shell: Caddy serves it for every other route (infra/caddy/Caddyfile).
import { copyFileSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const root = resolve(import.meta.dirname, '..')
const index = join(root, 'dist/index.html')
const marker = '<div id="root"></div>'
const shell = readFileSync(index, 'utf8')
if (!shell.includes(marker)) throw new Error(`prerender: ${marker} not found in dist/index.html`)
copyFileSync(index, join(root, 'dist/app.html'))
const { render } = await import(pathToFileURL(join(root, 'dist-ssr/prerender.js')).href)
const html = render()
if (!html.includes('<h1')) throw new Error('prerender: rendered HTML has no <h1>')
writeFileSync(
  index,
  shell.replace(marker, () => `<div id="root">${html}</div>`),
)
rmSync(join(root, 'dist-ssr'), { recursive: true, force: true })
console.log(`prerendered / (${html.length} bytes); dist/app.html = empty shell`)

// Bundle budget (§15.5, §18.3): initial JS (entry + statically imported chunks) must stay under the limit (gzip).
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const [dir = 'dist', limitArg = '184320'] = process.argv.slice(2)
const limit = Number(limitArg)
const html = readFileSync(join(dir, 'index.html'), 'utf8')
const initial = new Set([...html.matchAll(/(?:src|href)="\/(assets\/[^"]+\.js)"/g)].map((m) => m[1]))
// Follow static imports of the entry.
const seen = new Set()
const visit = (file) => {
  if (seen.has(file)) return
  seen.add(file)
  const code = readFileSync(join(dir, file), 'utf8')
  for (const m of code.matchAll(/(?:^|[;\n}])\s*import\s*(?:[^'"()]*?from\s*)?["']\.\/([^"']+\.js)["']/g))
    visit(`assets/${m[1]}`)
}
initial.forEach(visit)
let total = 0
for (const f of seen) total += gzipSync(readFileSync(join(dir, f))).length
const all = readdirSync(join(dir, 'assets')).filter((f) => f.endsWith('.js')).length
const kb = (n) => `${(n / 1024).toFixed(1)} KB`
console.log(`initial JS: ${kb(total)} gzip across ${seen.size} file(s) (of ${all} chunks); budget ${kb(limit)}`)
if (total > limit) {
  console.error('Bundle budget exceeded')
  process.exit(1)
}

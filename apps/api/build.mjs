// Bundles the API (and the worker re-uses the same approach) into one ESM file; node_modules stay external,
// workspace packages (@diu/*) are inlined so the image doesn't need TypeScript at runtime.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@diu/'))
// Named outputs: dist/server.js (the API), dist/cli.js (migrate, create-admin, … used by compose `migrate`) and
// dist/render-worker.js (the question-image worker thread, loaded by lib/renderPool.ts next to server.js).
await build({
  entryPoints: { server: 'src/server.ts', cli: 'src/cli/index.ts', 'render-worker': 'src/lib/renderWorker.ts' },
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  external: [...external, 'react', 'react-dom', '@react-email/*', 'drizzle-orm', 'postgres', 'pg-native'],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
})

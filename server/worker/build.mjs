import { build } from 'esbuild'
import { readFileSync } from 'node:fs'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)))
const external = Object.keys(pkg.dependencies).filter((d) => !d.startsWith('@diu/'))
await build({
  entryPoints: ['src/index.ts'],
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  target: 'node24',
  format: 'esm',
  sourcemap: true,
  jsx: 'automatic',
  external: [
    ...external,
    'pino-pretty',
    'qrcode',
    'otplib',
    'fastify*',
    '@fastify/*',
    'prom-client',
    'csv-parse',
    'csv-stringify',
    'ws',
  ],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: 'info',
})

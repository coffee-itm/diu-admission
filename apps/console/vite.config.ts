import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import tailwind from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'

const require = createRequire(import.meta.url)

/** Serves/emits @diu/ui's theme-init.js as /theme-init.js (external script → no 'unsafe-inline' needed). */
function themeInit(): Plugin {
  const src = () => readFileSync(require.resolve('@diu/ui/theme-init.js'), 'utf8')
  return {
    name: 'diu-theme-init',
    configureServer(server) {
      server.middlewares.use('/theme-init.js', (_req, res) => {
        res.setHeader('content-type', 'text/javascript')
        res.end(src())
      })
    },
    generateBundle() {
      this.emitFile({ type: 'asset', fileName: 'theme-init.js', source: src() })
    },
  }
}

const api = process.env.API_PROXY ?? 'http://localhost:3000'
export default defineConfig({
  plugins: [react({ babel: { plugins: [['babel-plugin-react-compiler', {}]] } }), tailwind(), themeInit()],
  server: { proxy: { '/v1': { target: api, ws: true, changeOrigin: false } } },
  preview: { proxy: { '/v1': { target: api, ws: true } } },
  base: process.env.CONSOLE_BASE ?? '/',
  build: {
    target: 'es2022',
    sourcemap: false,
    modulePreload: { polyfill: false },
    // Never inline fonts as data: URIs: the CSP is `font-src 'self'` (data: fonts are blocked and the glyph subset
    // silently falls back). Other small assets keep Vite's default inlining.
    assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/i.test(file) ? false : undefined),
  },
} as Parameters<typeof defineConfig>[0])

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

const env = process.env
function origin(value) {
  const u = new URL(value)
  if (u.origin !== value || !(u.protocol === 'https:' || (u.protocol === 'http:' && u.hostname === '127.0.0.1')))
    throw new Error('Expected exact HTTPS or private loopback origin')
  return value
}
const api = origin(env.API_ORIGIN)
const s3 = origin((env.S3_PUBLIC_ENDPOINT || env.S3_ENDPOINT).replace(/\/storage\/v1\/s3$/, ''))
const turnstile = env.VITE_TURNSTILE_SITE_KEY ? 'https://challenges.cloudflare.com' : ''
if (env.VITE_API_BASE !== `${api}/v1` || env.VITE_WS_BASE !== env.VITE_API_BASE || (env.CONSOLE_BASE ?? '/') !== '/')
  throw new Error('Both VITE bases must be API_ORIGIN/v1; serve both portals at /')
for (const portal of ['candidate', 'console']) {
  const candidate = portal === 'candidate'
  const root = join('client', portal, 'dist')
  const assets = readdirSync(join(root, 'assets'))
  for (const path of readdirSync(root, { recursive: true })) {
    if (statSync(join(root, path)).size > 25 * 1024 * 1024) throw new Error(`Pages file too large: ${path}`)
  }
  const js = assets
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(join(root, 'assets', file), 'utf8'))
    .join('\n')
  if (!js.includes(env.VITE_API_BASE) || js.includes(`${api}/v1/v1`))
    throw new Error(`Stale ${portal} build: API base mismatch`)
  const csp = [
    "default-src 'self'",
    `script-src 'self' ${candidate ? "'wasm-unsafe-eval'" : ''} ${turnstile}`,
    `frame-src 'self' ${turnstile}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: blob: ${s3}`,
    "font-src 'self'",
    "worker-src 'self' blob:",
    `connect-src 'self' ${api} ${api.replace(/^http/, 'ws')} ${s3} ${turnstile}`,
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "object-src 'none'",
    ...(candidate
      ? ["media-src 'self' blob: mediastream:", "require-trusted-types-for 'script'", 'trusted-types default']
      : []),
  ].join('; ')
  writeFileSync(
    join(root, '_headers'),
    `/*
  Content-Security-Policy: ${csp}
  Permissions-Policy: camera=(${candidate ? 'self' : ''}), microphone=(), geolocation=(), fullscreen=(self)
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-site
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=63072000; includeSubDomains
  Cache-Control: no-cache
/assets/*
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable
`,
  )
  // Disable Pages' implicit catch-all so a missing bundle never becomes cached HTML.
  writeFileSync(join(root, '404.html'), 'Not found')
}

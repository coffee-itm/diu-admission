#!/usr/bin/env node
// Local .env helper for a new machine (no dependencies; Node >= 24).
//
//   node scripts/env.mjs init    create .env from .env.example with fresh secrets + working dev defaults (never overwrites)
//   node scripts/env.mjs check   verify .env is complete and matches the passwords the compose `infra` services use
//   node scripts/env.mjs fix     like check, but rewrites mismatched dev values in place (only localhost dev URLs)
//
// The compose services take their passwords from VALKEY_PASSWORD / S3_ACCESS_KEY_ID / S3_SECRET_ACCESS_KEY in .env
// (with dev defaults). The host-side URLs (VALKEY_URL, S3_*) must use the same values, or `pnpm dev` can't reach
// them (the usual "valkey: false" in /v1/ready). There is no local Postgres: Supabase is the only database (§8.6),
// so DATABASE_URL / DATABASE_DIRECT_URL are checked for presence but never rewritten to a local default.
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const ENV = join(root, '.env')
const EXAMPLE = join(root, '.env.example')

// Defaults baked into compose.yaml (keep in sync with it).
const COMPOSE = {
  VALKEY_PASSWORD: 'valkey-dev-password',
  S3_ACCESS_KEY_ID: 'diu-dev-access',
  S3_SECRET_ACCESS_KEY: 'diu-dev-secret-key-change-me',
}

const b64 = (n) => randomBytes(n).toString('base64')
const b64url = (n) => randomBytes(n).toString('base64url')

/** Values `init` fills in. Secrets are generated; the rest point `pnpm dev` at the compose `infra` profile. */
const INIT = () => ({
  APP_ENCRYPTION_KEY: b64(32),
  JWT_SECRET: b64url(48),
  COOKIE_SECRET: b64url(32),
  S3_ENDPOINT: 'http://localhost:7070',
  S3_PUBLIC_ENDPOINT: 'http://localhost:7070',
  S3_FORCE_PATH_STYLE: 'true',
  S3_REGION: 'us-east-1', // versitygw rejects R2's 'auto'
  S3_BUCKET: 'diu-dev',
  S3_ACCESS_KEY_ID: COMPOSE.S3_ACCESS_KEY_ID,
  S3_SECRET_ACCESS_KEY: COMPOSE.S3_SECRET_ACCESS_KEY,
  RATE_LIMIT_MULTIPLIER: '50', // all local traffic (and E2E) shares 127.0.0.1; ignored in production
})

function parse(text) {
  const map = new Map()
  for (const line of text.split('\n')) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line)
    if (m) map.set(m[1], m[2].replace(/^"(.*)"$/, '$1'))
  }
  return map
}

/** Replace KEY=… lines in place (append if missing); keeps comments, order and unrelated lines. */
function setKeys(text, values) {
  const done = new Set()
  const out = text.split('\n').map((line) => {
    const m = /^([A-Z0-9_]+)=/.exec(line)
    if (m && m[1] in values) {
      done.add(m[1])
      return `${m[1]}=${values[m[1]]}`
    }
    return line
  })
  const missing = Object.keys(values).filter((k) => !done.has(k))
  if (missing.length) out.push('', '# added by scripts/env.mjs', ...missing.map((k) => `${k}=${values[k]}`))
  return out.join('\n')
}

const urlPassword = (u) => {
  try {
    return decodeURIComponent(new URL(u).password)
  } catch {
    return null
  }
}
const isLocal = (u) => {
  try {
    return ['localhost', '127.0.0.1'].includes(new URL(u).hostname)
  } catch {
    return false
  }
}
const withPassword = (u, pw) => {
  const url = new URL(u)
  url.password = encodeURIComponent(pw)
  return url.toString().replace(/\/$/, '')
}

async function check(env) {
  const problems = []
  const fixes = {}
  const get = (k) => env.get(k) ?? ''

  for (const k of ['APP_ENCRYPTION_KEY', 'JWT_SECRET', 'COOKIE_SECRET', 'DATABASE_URL', 'VALKEY_URL'])
    if (!get(k)) problems.push(`${k} is empty`)
  if (get('APP_ENCRYPTION_KEY') && Buffer.from(get('APP_ENCRYPTION_KEY'), 'base64').length !== 32)
    problems.push('APP_ENCRYPTION_KEY must be 32 bytes, base64')
  if (get('JWT_SECRET') && get('JWT_SECRET').length < 32) problems.push('JWT_SECRET must be >= 32 characters')
  if (get('COOKIE_SECRET') && get('COOKIE_SECRET').length < 16) problems.push('COOKIE_SECRET must be >= 16 characters')
  if (get('EMAIL_DRIVER') && !['smtp', 'console'].includes(get('EMAIL_DRIVER')))
    problems.push(`EMAIL_DRIVER=${get('EMAIL_DRIVER')} (allowed: smtp, console)`)

  // No local Postgres exists any more: DATABASE_URL / DATABASE_DIRECT_URL must be Supabase (checked as required
  // keys at the top). A pointer at localhost is a leftover from the old compose `postgres` service.
  for (const k of ['DATABASE_URL', 'DATABASE_DIRECT_URL'])
    if (isLocal(get(k)))
      problems.push(`${k} points at localhost, but Supabase is the only database (see docs/runbooks/supabase.md)`)
  const vk = get('VALKEY_PASSWORD') || COMPOSE.VALKEY_PASSWORD
  const vu = get('VALKEY_URL')
  if (vu && isLocal(vu) && urlPassword(vu) !== vk) {
    problems.push('VALKEY_URL password does not match the compose valkey (VALKEY_PASSWORD or its default)')
    fixes.VALKEY_URL = withPassword(vu, vk)
  }
  const s3 = get('S3_ENDPOINT')
  if (!s3) {
    problems.push('S3 is not configured (image upload + webcam snapshots disabled in `pnpm dev`)')
    const i = INIT()
    for (const k of [
      'S3_ENDPOINT',
      'S3_PUBLIC_ENDPOINT',
      'S3_FORCE_PATH_STYLE',
      'S3_REGION',
      'S3_BUCKET',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
    ])
      fixes[k] = i[k]
  } else if (isLocal(s3)) {
    for (const k of ['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])
      if (get(k) !== COMPOSE[k]) {
        problems.push(`${k} does not match the compose s3 service default`)
        fixes[k] = COMPOSE[k]
      }
  }
  // A local replica URL with nothing listening breaks `pnpm db:migrate` and the worker. The compose replica service
  // is gone (§8.6: Supabase only), so any localhost value here is a leftover — clear it.
  const ru = get('REPLICA_DATABASE_URL')
  if (ru && isLocal(ru)) {
    problems.push('REPLICA_DATABASE_URL points at localhost; there is no local replica any more (clearing it)')
    fixes.REPLICA_DATABASE_URL = ''
  }
  return { problems, fixes }
}

const cmd = process.argv[2] ?? 'check'
if (cmd === 'native') {
  const file = join(process.env.DIU_NATIVE_STATE, 'local.env')
  const db = b64url(24)
  const vk = b64url(24)
  const access = randomBytes(10).toString('hex')
  const secret = b64url(32)
  const api = 'http://127.0.0.1:13000'
  const candidate = 'http://127.0.0.1:15173'
  const staff = 'http://127.0.0.1:15174'
  const storage = 'http://127.0.0.1:17070'
  const values = {
    ...INIT(),
    NODE_ENV: 'development',
    HOST: '127.0.0.1',
    PORT: 13000,
    TRUST_PROXY: 'false',
    APP_ORIGIN_CANDIDATE: candidate,
    APP_ORIGIN_CONSOLE: staff,
    API_ORIGIN: api,
    CANDIDATE_URL: candidate,
    CONSOLE_URL: staff,
    MAILPIT_URL: 'http://127.0.0.1:18025',
    VITE_API_BASE: api + '/v1',
    VITE_WS_BASE: api + '/v1',
    CONSOLE_BASE: '/',
    PGUSER: 'diu',
    PGHOST: '127.0.0.1',
    PGPORT: 15432,
    PGPASSWORD: db,
    DATABASE_URL: `postgres://diu:${db}@127.0.0.1:15432/diu_e2e`,
    TEST_DATABASE_URL: `postgres://diu:${db}@127.0.0.1:15432/diu_test`,
    VALKEY_PASSWORD: vk,
    VALKEY_URL: `redis://:${vk}@127.0.0.1:16379/14`,
    TEST_VALKEY_URL: `redis://:${vk}@127.0.0.1:16380/15`,
    S3_BUCKET: 'diu-e2e',
    S3_ENDPOINT: storage,
    S3_PUBLIC_ENDPOINT: storage,
    S3_ACCESS_KEY_ID: access,
    S3_SECRET_ACCESS_KEY: secret,
    TEST_S3_BUCKET: 'diu-test',
    TEST_S3_ENDPOINT: storage,
    TEST_S3_ACCESS: access,
    TEST_S3_SECRET: secret,
    EMAIL_DRIVER: 'smtp',
    SMTP_HOST: '127.0.0.1',
    SMTP_PORT: 11025,
    WORKER_METRICS_PORT: 19464,
    RENDER_WORKERS: 1,
    DB_POOL_MAX: 6,
    LOG_LEVEL: 'info',
  }
  if (!existsSync(file))
    writeFileSync(
      file,
      Object.entries(values)
        .map(([k, v]) => `${k}=${v}\n`)
        .join(''),
      { mode: 0o600, flag: 'wx' },
    )
  process.exit(0)
}
if (cmd === 'init') {
  if (existsSync(ENV)) {
    console.log('.env already exists; not touching it (run `node scripts/env.mjs check`).')
    process.exit(0)
  }
  writeFileSync(ENV, setKeys(readFileSync(EXAMPLE, 'utf8'), INIT()))
  console.log('Created .env from .env.example with fresh secrets and local dev defaults.')
  process.exit(0)
}
if (cmd !== 'check' && cmd !== 'fix') {
  console.error('usage: node scripts/env.mjs init|check|fix')
  process.exit(2)
}
if (!existsSync(ENV)) {
  console.error('.env is missing. Run `node scripts/env.mjs init` first.')
  process.exit(1)
}
const text = readFileSync(ENV, 'utf8')
const { problems, fixes } = await check(parse(text))
if (problems.length === 0) {
  console.log('.env OK')
  process.exit(0)
}
for (const p of problems) console.log(`- ${p}`)
if (cmd === 'fix' && Object.keys(fixes).length) {
  writeFileSync(ENV, setKeys(text, fixes))
  console.log(`Fixed in .env: ${Object.keys(fixes).join(', ')}`)
  const left = (await check(parse(readFileSync(ENV, 'utf8')))).problems
  if (left.length) {
    console.log('Still needs your attention:')
    for (const p of left) console.log(`- ${p}`)
    process.exit(1)
  }
  process.exit(0)
}
process.exit(1)

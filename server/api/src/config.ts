import { z } from 'zod'
import { renderWorkerDefault } from './lib/cpus'

const bool = z.union([z.boolean(), z.string()]).transform((v) => v === true || v === 'true' || v === '1')

/** An empty env var (`FOO=` in .env / compose) counts as unset, not as 0. */
const emptyAsUnset = (v: unknown) => (v === '' ? undefined : v)

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(3000),
  HOST: z.string().default('0.0.0.0'),
  APP_ORIGIN_CANDIDATE: z.url().default('http://localhost:5173'),
  APP_ORIGIN_CONSOLE: z.url().default('http://localhost:5174'),
  API_ORIGIN: z.url().default('http://localhost:3000'),
  /**
   * Additional browser origins allowed by CORS + the WebSocket origin check (comma separated).
   * Vercel preview deployments get a new hostname per commit: add the preview origin here, or use the
   * stable production domains. Origins are normalised to scheme + host + port.
   */
  CORS_EXTRA_ORIGINS: z
    .string()
    .default('')
    .transform((v) =>
      v
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.url())),
  /**
   * Refresh-cookie SameSite policy. `strict` is right when the API and the SPAs share a site (Caddy path mode,
   * subdomains of one registrable domain). `none` is required when the API is on a different site (Vercel +
   * codespace) and always uses Secure; Safari/iOS may still block third-party cookies (see docs/runbooks/deploy.md).
   */
  COOKIE_SAME_SITE: z.enum(['strict', 'lax', 'none']).default('strict'),
  APP_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'APP_ENCRYPTION_KEY must be 32 bytes, base64'),
  JWT_SECRET: z.string().min(32),
  COOKIE_SECRET: z.string().min(16),
  DATABASE_URL: z.string().min(1),
  DATABASE_DIRECT_URL: z.string().optional(),
  DB_POOL_MAX: z.coerce.number().int().positive().default(20),
  VALKEY_URL: z.string().min(1),
  FLUSH_INTERVAL_MS: z.coerce.number().int().min(500).default(10_000),
  EMAIL_DRIVER: z.enum(['smtp', 'console']).default('smtp'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().int().default(1025),
  SMTP_USER: z.string().optional(),
  SMTP_PASS: z.string().optional(),
  SMTP_SECURE: bool.default(false),
  EMAIL_FROM: z.string().default('DIU Admission <no-reply@example.edu>'),
  EMAIL_RATE_PER_MIN: z.coerce.number().int().min(1).default(60),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(1024).default(65_536),
  /**
   * Which proxies may set X-Forwarded-For. Default: private networks only (Caddy on the internal Docker network), so the
   * first PUBLIC address in the chain is the client — an outside client can't spoof its IP. `true` (trust everything)
   * is refused in production.
   */
  TRUST_PROXY: z
    .string()
    .default('loopback,linklocal,uniquelocal')
    .transform((v): boolean | string | number =>
      v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? Number(v) : v,
    ),
  /** Worker threads rendering question images (render_mode = image). 0 = render inline on the event loop. Default: usable CPUs (container limit aware) - 1. */
  RENDER_WORKERS: z.preprocess(
    emptyAsUnset,
    z.coerce
      .number()
      .int()
      .min(0)
      .max(64)
      .default(() => renderWorkerDefault()),
  ),
  /** Image renders allowed to wait for a free worker; beyond that the API answers 503 RATE_LIMITED + Retry-After. */
  RENDER_QUEUE_MAX: z.preprocess(emptyAsUnset, z.coerce.number().int().min(1).max(10_000).default(200)),
  RUN_MIGRATIONS: bool.default(false),
  /** Cloudflare Turnstile: when set, register/login/forgot require a valid token (fail closed). */
  TURNSTILE_SECRET: z.string().optional(),
  TURNSTILE_VERIFY_URL: z.url().default('https://challenges.cloudflare.com/turnstile/v0/siteverify'),
  S3_ENDPOINT: z.string().optional(),
  /** Public URL browsers use for presigned links (defaults to S3_ENDPOINT). */
  S3_PUBLIC_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool.default(false),
  /** Dev/test only: multiplies every per-route rate limit (all local traffic shares 127.0.0.1). Ignored in production. */
  RATE_LIMIT_MULTIPLIER: z.coerce.number().min(1).max(1000).default(1),
})

export type Config = z.infer<typeof schema> & { isProd: boolean; isTest: boolean; encryptionKey: Buffer }

/** Scheme + host + port, so a path in APP_ORIGIN_CONSOLE (`…/console`) still matches the browser Origin header. */
export function originOf(url: string): string {
  return new URL(url).origin
}

/** Every browser origin allowed to call the API (CORS + WebSocket upgrade), normalised and deduplicated. */
export function allowedOrigins(
  config: Pick<Config, 'APP_ORIGIN_CANDIDATE' | 'APP_ORIGIN_CONSOLE' | 'CORS_EXTRA_ORIGINS'>,
): string[] {
  return [
    ...new Set([
      originOf(config.APP_ORIGIN_CANDIDATE),
      originOf(config.APP_ORIGIN_CONSOLE),
      ...config.CORS_EXTRA_ORIGINS.map(originOf),
    ]),
  ]
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = schema.safeParse(env)
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n')
    throw new Error(`Invalid environment:\n${issues}`)
  }
  const c = parsed.data
  if (c.NODE_ENV === 'production' && !c.TURNSTILE_VERIFY_URL.startsWith('https://'))
    throw new Error('TURNSTILE_VERIFY_URL must be https in production')
  if (c.NODE_ENV === 'production') {
    if (c.HOST !== '127.0.0.1' || c.TRUST_PROXY !== 'loopback')
      throw new Error('Require HOST=127.0.0.1 and TRUST_PROXY=loopback')
    if (c.RUN_MIGRATIONS) throw new Error('Run migrations separately before activation')
    const origins = [c.APP_ORIGIN_CANDIDATE, c.APP_ORIGIN_CONSOLE, c.API_ORIGIN]
    const domain = new URL(c.API_ORIGIN).hostname.split('.').slice(1).join('.')
    if (
      c.CORS_EXTRA_ORIGINS.length ||
      c.COOKIE_SAME_SITE !== 'strict' ||
      new Set(origins).size !== 3 ||
      !domain.includes('.') ||
      /(?:^|\.)(pages\.dev|vercel\.app)$/.test(domain) ||
      origins.some((s) => {
        const u = new URL(s)
        return u.protocol !== 'https:' || u.origin !== s || u.hostname.split('.').slice(1).join('.') !== domain
      })
    )
      throw new Error('Require three distinct sibling HTTPS origins and strict cookies; no preview origins')
    for (const connection of [c.DATABASE_URL, c.DATABASE_DIRECT_URL].filter(Boolean)) {
      const u = new URL(connection!)
      if (
        !['postgres:', 'postgresql:'].includes(u.protocol) ||
        u.search !== '?sslmode=verify-full' ||
        env.NODE_TLS_REJECT_UNAUTHORIZED === '0'
      )
        throw new Error('Postgres requires verified TLS (?sslmode=verify-full)')
    }
    if (
      !/^redis:\/\/:[A-Za-z0-9_-]+@127\.0\.0\.1:[1-9]\d{0,4}(\/\d+)?$/.test(c.VALKEY_URL) ||
      !URL.canParse(c.VALKEY_URL)
    )
      throw new Error('Require authenticated loopback Valkey')
    if (
      c.EMAIL_DRIVER !== 'smtp' ||
      !env.SMTP_HOST?.trim() ||
      !env.SMTP_PORT ||
      c.SMTP_PORT < 1 ||
      c.SMTP_PORT > 65535 ||
      !c.SMTP_USER?.trim() ||
      !c.SMTP_PASS?.trim() ||
      !env.EMAIL_FROM?.trim()
    )
      throw new Error('Production requires authenticated SMTP and an explicit sender')
  }
  return {
    ...c,
    isProd: c.NODE_ENV === 'production',
    isTest: c.NODE_ENV === 'test',
    encryptionKey: Buffer.from(c.APP_ENCRYPTION_KEY, 'base64'),
  }
}

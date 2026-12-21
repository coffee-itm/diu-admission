import { describe, expect, it } from 'vitest'
import { allowedOrigins, loadConfig } from './config'
import { assertDisposable } from '../../../scripts/test-targets'

const base = {
  NODE_ENV: 'test',
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  JWT_SECRET: 'test-jwt-secret-that-is-long-enough-1234567890',
  COOKIE_SECRET: 'test-cookie-secret-123',
  DATABASE_URL: 'postgres://localhost/test',
  VALKEY_URL: 'redis://localhost:6379',
}

describe('native deployment', () => {
  const prod = {
    ...base,
    NODE_ENV: 'production',
    HOST: '127.0.0.1',
    TRUST_PROXY: 'loopback',
    DATABASE_URL: 'postgres://app_rw:secret@db.example.org:6543/postgres?sslmode=verify-full',
    VALKEY_URL: 'redis://:secret@127.0.0.1:6379',
    APP_ORIGIN_CANDIDATE: 'https://admission.example.edu',
    APP_ORIGIN_CONSOLE: 'https://staff.example.edu',
    API_ORIGIN: 'https://api.example.edu',
    SMTP_HOST: 'mail.example.edu',
    SMTP_PORT: '465',
    SMTP_USER: 'sender',
    SMTP_PASS: 'test',
    EMAIL_FROM: 'sender@example.edu',
  }
  it('accepts sibling HTTPS origins and authenticated local Valkey', () => {
    expect(loadConfig(prod as NodeJS.ProcessEnv).isProd).toBe(true)
  })
  it.each([
    { HOST: '0.0.0.0' },
    { TRUST_PROXY: '1' },
    { CORS_EXTRA_ORIGINS: 'https://preview.pages.dev' },
    { APP_ORIGIN_CONSOLE: 'https://preview.pages.dev' },
    { API_ORIGIN: 'http://api.example.edu' },
    { DATABASE_URL: prod.DATABASE_URL.replace('verify-full', 'require') },
    { VALKEY_URL: 'redis://localhost:6379' },
    { VALKEY_URL: 'redis://user:pw@127.0.0.1:6379' },
    { EMAIL_DRIVER: 'console' },
    { SMTP_PASS: '' },
    { SMTP_HOST: '' },
    { SMTP_PORT: '0' },
    { EMAIL_FROM: '' },
    { COOKIE_SAME_SITE: 'none' },
    { RUN_MIGRATIONS: 'true' },
  ])('refuses unsafe production settings %j', (extra) => {
    expect(() => loadConfig({ ...prod, ...extra } as NodeJS.ProcessEnv)).toThrow()
  })
  it('rejects shared resources and connection overrides before test cleanup', () => {
    const targets = {
      DATABASE_URL: 'postgres://diu:pw@127.0.0.1:15432/diu_test',
      VALKEY_URL: 'redis://:pw@127.0.0.1:16380/15',
      S3_BUCKET: 'diu-test',
      S3_ENDPOINT: 'http://127.0.0.1:17070',
    }
    assertDisposable(targets, 'test')
    for (const extra of [
      { DATABASE_URL: targets.DATABASE_URL + '?host=remote' },
      { DATABASE_URL: targets.DATABASE_URL.replace('diu_test', 'postgres') },
      { VALKEY_URL: 'redis://127.0.0.1:6379/0' },
      { S3_BUCKET: 'diu-e2e' },
      { S3_ENDPOINT: 'https://r2.example.org' },
    ])
      expect(() => assertDisposable({ ...targets, ...extra }, 'test')).toThrow()
  })
})

describe('config: EMAIL_DRIVER (D-06c)', () => {
  it('accepts smtp and console', () => {
    expect(loadConfig({ ...base, EMAIL_DRIVER: 'smtp' } as NodeJS.ProcessEnv).EMAIL_DRIVER).toBe('smtp')
    expect(loadConfig({ ...base, EMAIL_DRIVER: 'console' } as NodeJS.ProcessEnv).EMAIL_DRIVER).toBe('console')
  })

  it('defaults to smtp', () => {
    expect(loadConfig(base as NodeJS.ProcessEnv).EMAIL_DRIVER).toBe('smtp')
  })

  it('rejects the removed ses driver', () => {
    expect(() => loadConfig({ ...base, EMAIL_DRIVER: 'ses' } as NodeJS.ProcessEnv)).toThrow(/EMAIL_DRIVER/)
  })
})

describe('config: TURNSTILE_VERIFY_URL (D-06d)', () => {
  it('must be a URL, and https in production', () => {
    expect(() => loadConfig({ ...base, TURNSTILE_VERIFY_URL: 'not a url' } as NodeJS.ProcessEnv)).toThrow(
      /TURNSTILE_VERIFY_URL/,
    )
    expect(
      loadConfig({ ...base, TURNSTILE_VERIFY_URL: 'http://127.0.0.1:9/verify' } as NodeJS.ProcessEnv)
        .TURNSTILE_VERIFY_URL,
    ).toMatch(/^http:/)
    expect(() =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        TURNSTILE_VERIFY_URL: 'http://evil.example/verify',
      } as NodeJS.ProcessEnv),
    ).toThrow(/https/)
  })
})

describe('config: cross-site deployment (Vercel + codespace)', () => {
  const load = (extra: Record<string, string>) => loadConfig({ ...base, ...extra } as NodeJS.ProcessEnv)

  it('parses extra CORS origins and rejects a malformed one', () => {
    expect(load({ CORS_EXTRA_ORIGINS: 'https://a.example, https://b.example/' }).CORS_EXTRA_ORIGINS).toEqual([
      'https://a.example',
      'https://b.example/',
    ])
    expect(load({ CORS_EXTRA_ORIGINS: '' }).CORS_EXTRA_ORIGINS).toEqual([])
    expect(() => load({ CORS_EXTRA_ORIGINS: 'not-a-url' })).toThrow(/CORS_EXTRA_ORIGINS/)
  })

  it('accepts SameSite=none for cross-site refresh cookies and defaults to strict', () => {
    expect(load({}).COOKIE_SAME_SITE).toBe('strict')
    expect(load({ COOKIE_SAME_SITE: 'none' }).COOKIE_SAME_SITE).toBe('none')
    expect(() => load({ COOKIE_SAME_SITE: 'sometimes' })).toThrow(/COOKIE_SAME_SITE/)
  })

  it('normalises origins (a console path still matches the browser Origin header) and dedupes', () => {
    const c = load({
      APP_ORIGIN_CANDIDATE: 'https://app.example/',
      APP_ORIGIN_CONSOLE: 'https://app.example/console',
      CORS_EXTRA_ORIGINS: 'https://preview-1.vercel.app, https://app.example',
    })
    expect(allowedOrigins(c)).toEqual(['https://app.example', 'https://preview-1.vercel.app'])
  })
})

describe('config: RENDER_WORKERS / RENDER_QUEUE_MAX (D-25)', () => {
  const load = (extra: Record<string, string>) => loadConfig({ ...base, ...extra } as NodeJS.ProcessEnv)
  it('defaults to cpus - 1 (at least 1) and a 200-job queue', () => {
    const c = load({})
    expect(c.RENDER_WORKERS).toBeGreaterThanOrEqual(1)
    expect(c.RENDER_QUEUE_MAX).toBe(200)
  })
  it('treats an empty value as unset, not as 0 (inline)', () => {
    const c = load({ RENDER_WORKERS: '', RENDER_QUEUE_MAX: '' })
    expect(c.RENDER_WORKERS).toBe(load({}).RENDER_WORKERS)
    expect(c.RENDER_WORKERS).toBeGreaterThanOrEqual(1)
    expect(c.RENDER_QUEUE_MAX).toBe(200)
  })
  it('accepts an explicit 0 (inline) and rejects out-of-range values', () => {
    expect(load({ RENDER_WORKERS: '0' }).RENDER_WORKERS).toBe(0)
    expect(load({ RENDER_WORKERS: '4', RENDER_QUEUE_MAX: '10' })).toMatchObject({
      RENDER_WORKERS: 4,
      RENDER_QUEUE_MAX: 10,
    })
    expect(() => load({ RENDER_WORKERS: '-1' })).toThrow(/RENDER_WORKERS/)
    expect(() => load({ RENDER_QUEUE_MAX: '0' })).toThrow(/RENDER_QUEUE_MAX/)
  })
})

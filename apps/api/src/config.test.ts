import { describe, expect, it } from 'vitest'
import { loadConfig } from './config'

const base = {
  NODE_ENV: 'test',
  APP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
  JWT_SECRET: 'test-jwt-secret-that-is-long-enough-1234567890',
  COOKIE_SECRET: 'test-cookie-secret-123',
  DATABASE_URL: 'postgres://localhost/test',
  VALKEY_URL: 'redis://localhost:6379',
}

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

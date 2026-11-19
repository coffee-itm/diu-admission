import { describe, expect, it, vi } from 'vitest'
import { ApiClient, ApiError } from './client'
import { ServerClock } from './clock'

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const now = () => new Date().toISOString()

describe('ApiClient', () => {
  it('silently refreshes once on 401 and retries (single-flight)', async () => {
    let token = 'old'
    const f = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const u = String(url)
      const auth = (init?.headers as Record<string, string>).authorization
      if (u.endsWith('/auth/refresh')) {
        token = 'new'
        return json(200, { data: { accessToken: 'new' }, serverTime: now() })
      }
      if (auth !== `Bearer ${token}` || token === 'old')
        return json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' }, requestId: 'r', serverTime: now() })
      return json(200, { data: { ok: true }, serverTime: now() })
    })
    const c = new ApiClient({ client: 'candidate', fetch: f as unknown as typeof fetch })
    c.setToken('old')
    const [a, b] = await Promise.all([c.get<{ ok: boolean }>('/me'), c.get<{ ok: boolean }>('/me')])
    expect(a.ok && b.ok).toBe(true)
    expect(f.mock.calls.filter((x) => String(x[0]).endsWith('/auth/refresh'))).toHaveLength(1)
    expect(c.accessToken).toBe('new')
  })

  it('idempotencyKey sets the Idempotency-Key header on post and put only when given', async () => {
    const f = vi.fn(async () => json(200, { data: { ok: true }, serverTime: now() }))
    const c = new ApiClient({ client: 'console', fetch: f as unknown as typeof fetch })
    const sent = (i: number) =>
      ((f.mock.calls[i] as unknown as [string, RequestInit])[1].headers as Record<string, string>)['idempotency-key']
    await c.post('/exams/1/release/execute', {}, { idempotencyKey: 'key-12345678' })
    await c.put('/exams/1/release', { releaseAt: 'x' }, { idempotencyKey: 'key-87654321' })
    await c.post('/other')
    expect(sent(0)).toBe('key-12345678')
    expect(sent(1)).toBe('key-87654321')
    expect(sent(2)).toBeUndefined()
  })

  it('ignores serverTime from a replayed response', async () => {
    const stale = new Date(Date.now() - 3_600_000).toISOString()
    const f = vi.fn(
      async () =>
        new Response(JSON.stringify({ data: {}, serverTime: stale }), {
          status: 200,
          headers: { 'content-type': 'application/json', 'idempotency-replayed': 'true' },
        }),
    )
    const c = new ApiClient({ client: 'candidate', fetch: f as unknown as typeof fetch })
    await c.post('/sessions/x/submit', {}, { idempotencyKey: 'key-12345678' })
    expect(c.clock.offset).toBe(0)
  })

  it('maps the error envelope and calls onSessionExpired when refresh fails', async () => {
    const expired = vi.fn()
    const f = vi.fn(async (url: string | URL | Request) =>
      String(url).endsWith('/auth/refresh')
        ? json(401, { error: { code: 'UNAUTHENTICATED', message: 'no' }, serverTime: now() })
        : json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' }, requestId: 'r1', serverTime: now() }),
    )
    const c = new ApiClient({ client: 'console', fetch: f as unknown as typeof fetch, onSessionExpired: expired })
    await expect(c.get('/me')).rejects.toMatchObject({ status: 401, code: 'UNAUTHENTICATED', requestId: 'r1' })
    expect(expired).toHaveBeenCalledOnce()
  })

  it('field errors from details', () => {
    expect(new ApiError(400, 'VALIDATION_FAILED', 'Too weak', { field: 'password' }).fieldErrors).toEqual({
      password: 'Too weak',
    })
    expect(new ApiError(400, 'VALIDATION_FAILED', 'x', [{ path: '/email', message: 'Invalid' }]).fieldErrors).toEqual({
      email: 'Invalid',
    })
  })

  it('network failures become ApiError NETWORK', async () => {
    const c = new ApiClient({
      client: 'candidate',
      fetch: (async () => {
        throw new TypeError('offline')
      }) as unknown as typeof fetch,
    })
    await expect(c.get('/x')).rejects.toMatchObject({ code: 'NETWORK', status: 0 })
  })
})

describe('ServerClock', () => {
  it('uses the median of the last 5 offsets', () => {
    const c = new ServerClock()
    const t = 1_000_000
    for (const off of [100, 5000, 120, 110, 90, 105]) c.record(new Date(t + off).toISOString(), t, t)
    expect(c.offset).toBe(110)
    expect(Math.abs(c.now() - (Date.now() + 110))).toBeLessThan(5)
  })
  it('is 0 without samples and ignores bad input', () => {
    const c = new ServerClock()
    c.record('nope', 0, 0)
    expect(c.offset).toBe(0)
  })
})

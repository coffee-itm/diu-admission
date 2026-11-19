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

  it('a refresh that cannot reach the server is a retryable NETWORK error, not a sign-out (D-26)', async () => {
    const expired = vi.fn()
    const f = vi.fn(async (url: string | URL | Request) => {
      if (String(url).endsWith('/auth/refresh')) throw new TypeError('Failed to fetch')
      return json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' }, serverTime: now() })
    })
    const c = new ApiClient({ client: 'candidate', fetch: f as unknown as typeof fetch, onSessionExpired: expired })
    c.setToken('old-token')
    await expect(c.get('/me')).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
    expect(expired).not.toHaveBeenCalled()
    expect(c.accessToken).toBe('old-token') // kept for the retry
    expect(await c.refresh()).toBe(false) // public API unchanged: false = no new token
    expect(c.accessToken).toBe('old-token')
  })

  it('a 5xx/429 from refresh (e.g. a proxy 502 during a deploy) keeps the session too (D-26)', async () => {
    for (const status of [502, 503, 429]) {
      const expired = vi.fn()
      const f = vi.fn(async (url: string | URL | Request) =>
        String(url).endsWith('/auth/refresh')
          ? new Response('bad gateway', { status })
          : json(401, { error: { code: 'UNAUTHENTICATED', message: 'expired' }, serverTime: now() }),
      )
      const c = new ApiClient({ client: 'candidate', fetch: f as unknown as typeof fetch, onSessionExpired: expired })
      c.setToken('old-token')
      await expect(c.get('/me')).rejects.toMatchObject({ status: 0, code: 'NETWORK' })
      expect(expired).not.toHaveBeenCalled()
      expect(c.accessToken).toBe('old-token')
    }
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

  describe('timeouts', () => {
    // A fetch that honours init.signal like the real one: rejects with the abort reason.
    const stalled = ((_u: unknown, init?: RequestInit) =>
      new Promise((_res, rej) =>
        init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)),
      )) as unknown as typeof fetch
    const after = (ms: number, init: RequestInit | undefined, make: () => Response) =>
      new Promise<Response>((res, rej) => {
        const t = setTimeout(() => res(make()), ms)
        init?.signal?.addEventListener('abort', () => (clearTimeout(t), rej(init.signal!.reason)))
      })
    const ok = () => json(200, { data: { ok: true }, serverTime: now() })

    it('a stalled request times out as NETWORK', async () => {
      const c = new ApiClient({ client: 'candidate', fetch: stalled, timeoutMs: 50 })
      const t0 = Date.now()
      await expect(c.get('/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK', details: { timeout: true } })
      expect(Date.now() - t0).toBeGreaterThanOrEqual(40)
      expect(Date.now() - t0).toBeLessThan(500)
    })

    it('a stalled body read times out', async () => {
      const f = ((_u: unknown, init?: RequestInit) => {
        const body = new ReadableStream({
          start(ctrl) {
            ctrl.enqueue(new TextEncoder().encode('{"data":'))
            init?.signal?.addEventListener('abort', () => ctrl.error(init.signal!.reason))
          },
        })
        return Promise.resolve(new Response(body, { status: 200 }))
      }) as unknown as typeof fetch
      const c = new ApiClient({ client: 'candidate', fetch: f, timeoutMs: 50 })
      await expect(c.get('/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK', details: { timeout: true } })
      await expect(c.text('/x')).rejects.toMatchObject({ status: 0, code: 'NETWORK', details: { timeout: true } })
    })

    it('per-request override wins', async () => {
      const f = ((_u: unknown, init?: RequestInit) => after(150, init, ok)) as unknown as typeof fetch
      const c = new ApiClient({ client: 'console', fetch: f, timeoutMs: 50 })
      await expect(c.get('/x')).rejects.toMatchObject({ code: 'NETWORK', details: { timeout: true } })
      await expect(c.post('/x', {}, { timeoutMs: 500 })).resolves.toEqual({ ok: true })
      await expect(c.request('POST', '/x', {}, { timeoutMs: 500 })).resolves.toMatchObject({ data: { ok: true } })
    })

    it('timeoutMs: 0 disables', async () => {
      const seen: Array<AbortSignal | null | undefined> = []
      const f = ((_u: unknown, init?: RequestInit) => (
        seen.push(init?.signal),
        after(100, init, ok)
      )) as unknown as typeof fetch
      const c = new ApiClient({ client: 'console', fetch: f, timeoutMs: 50 })
      await expect(c.post('/x', {}, { timeoutMs: 0 })).resolves.toEqual({ ok: true })
      expect(seen[0]).toBeUndefined()
      const d = new ApiClient({ client: 'console', fetch: f, timeoutMs: 0 })
      await expect(d.get('/x')).resolves.toEqual({ ok: true })
    })

    it('defaults to 30 s', async () => {
      const seen: Array<AbortSignal | null | undefined> = []
      const f = (async (_u: unknown, init?: RequestInit) => (seen.push(init?.signal), ok())) as unknown as typeof fetch
      await new ApiClient({ client: 'console', fetch: f }).get('/x')
      expect(seen[0]).toBeInstanceOf(AbortSignal)
    })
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

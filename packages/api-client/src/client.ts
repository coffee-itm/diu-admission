import type { ErrorCode } from '@diu/schemas'
import { ServerClock } from './clock'

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: ErrorCode | 'NETWORK',
    message: string,
    readonly details?: unknown,
    readonly requestId?: string,
  ) {
    super(message)
  }
  /** Field errors as { field: message } for forms. */
  get fieldErrors(): Record<string, string> {
    const d = this.details as
      { field?: string } | Array<{ path?: string | Array<string | number>; message?: string }> | undefined
    if (!d) return {}
    if (!Array.isArray(d)) return d.field ? { [d.field]: this.message } : {}
    const out: Record<string, string> = {}
    for (const i of d) {
      const p = Array.isArray(i.path) ? i.path.join('.') : (i.path ?? '').replace(/^\//, '').replace(/\//g, '.')
      if (p && i.message) out[p] = i.message
    }
    return out
  }
}

export interface ApiClientOptions {
  baseUrl?: string
  client: 'candidate' | 'console'
  fetch?: typeof fetch
  onSessionExpired?: () => void
}

/** `idempotencyKey` → `Idempotency-Key` header. Generate it once per user action (`crypto.randomUUID()`) and reuse it for retries. */
export interface RequestOpts {
  headers?: Record<string, string>
  idempotencyKey?: string
}
const withKey = (o: RequestOpts) => ({
  headers: o.idempotencyKey ? { ...o.headers, 'idempotency-key': o.idempotencyKey } : o.headers,
})

export type Envelope<T> = { data: T; meta?: Record<string, unknown>; serverTime: string }

/**
 * Typed fetch client (R-009): access token kept in memory only, silent refresh on 401 through the httpOnly
 * refresh cookie (single-flight), error envelope → ApiError, server clock sync on every response.
 */
export class ApiClient {
  readonly clock = new ServerClock()
  private token: string | null = null
  private refreshing: Promise<boolean> | null = null
  private readonly base: string
  private readonly f: typeof fetch

  constructor(private readonly opts: ApiClientOptions) {
    this.base = opts.baseUrl ?? '/v1'
    this.f = opts.fetch ?? ((...a) => fetch(...a))
  }

  get accessToken() {
    return this.token
  }
  setToken(t: string | null) {
    this.token = t
  }

  /** Uses the refresh cookie to get a new access token. Concurrent callers share one request. */
  refresh(): Promise<boolean> {
    this.refreshing ??= (async () => {
      try {
        const r = await this.raw<{ accessToken: string }>('POST', '/auth/refresh', undefined, { auth: false })
        this.token = r.data.accessToken
        return true
      } catch {
        this.token = null
        return false
      } finally {
        this.refreshing = null
      }
    })()
    return this.refreshing
  }

  private async raw<T>(
    method: string,
    path: string,
    body?: unknown,
    o: { auth?: boolean; headers?: Record<string, string>; text?: boolean } = {},
  ): Promise<Envelope<T>> {
    const headers: Record<string, string> = { 'x-client': this.opts.client, ...o.headers }
    if (body !== undefined && !(typeof body === 'string')) headers['content-type'] = 'application/json'
    if (o.auth !== false && this.token) headers.authorization = `Bearer ${this.token}`
    const sentAt = Date.now()
    let res: Response
    try {
      res = await this.f(`${this.base}${path}`, {
        method,
        headers,
        credentials: 'include',
        body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
      })
    } catch {
      throw new ApiError(0, 'NETWORK', 'Network error — check your connection')
    }
    const receivedAt = Date.now()
    if (o.text && res.ok) return { data: (await res.text()) as T, serverTime: new Date().toISOString() }
    const json = (await res.json().catch(() => null)) as
      (Envelope<T> & { error?: { code: ErrorCode; message: string; details?: unknown }; requestId?: string }) | null
    // A replayed response carries the first attempt's serverTime: it would skew the offset estimate.
    if (json?.serverTime && !res.headers.get('idempotency-replayed'))
      this.clock.record(json.serverTime, sentAt, receivedAt)
    if (!res.ok || !json || json.error) {
      throw new ApiError(
        res.status,
        json?.error?.code ?? 'INTERNAL',
        json?.error?.message ?? `Request failed (${res.status})`,
        json?.error?.details,
        json?.requestId,
      )
    }
    return json
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    o: { headers?: Record<string, string>; text?: boolean; retry?: boolean } = {},
  ): Promise<Envelope<T>> {
    try {
      return await this.raw<T>(method, path, body, o)
    } catch (e) {
      const isAuthRoute = path.startsWith('/auth/')
      if (e instanceof ApiError && e.status === 401 && !isAuthRoute && o.retry !== false) {
        if (await this.refresh()) return this.raw<T>(method, path, body, o)
        this.opts.onSessionExpired?.()
      }
      throw e
    }
  }

  get = <T>(path: string) => this.request<T>('GET', path).then((r) => r.data)
  getEnvelope = <T>(path: string) => this.request<T>('GET', path)
  post = <T>(path: string, body: unknown = {}, o: RequestOpts = {}) =>
    this.request<T>('POST', path, body, withKey(o)).then((r) => r.data)
  patch = <T>(path: string, body: unknown = {}) => this.request<T>('PATCH', path, body).then((r) => r.data)
  put = <T>(path: string, body: unknown = {}, o: RequestOpts = {}) =>
    this.request<T>('PUT', path, body, withKey(o)).then((r) => r.data)
  del = <T>(path: string) => this.request<T>('DELETE', path).then((r) => r.data)
  text = (path: string) => this.request<string>('GET', path, undefined, { text: true }).then((r) => r.data)
}

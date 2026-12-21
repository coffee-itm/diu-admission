import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createContext } from '../src/core/context'
import { buildApp } from '../src/app'
import { http, setupApp, testConfig, type TestEnv } from './helpers'

let env: TestEnv
beforeAll(async () => (env = await setupApp()))
afterAll(async () => env.close())

type Json = { [k: string]: unknown }
const FORBIDDEN = new Set(['is_correct', 'isCorrect', 'correctIndex', 'correct_index', 'explanation'])

/** Every property name reachable from `node`, following local `$ref`s into the document. */
function keysOf(doc: Json, node: unknown, seen = new Set<string>(), out = new Set<string>()): Set<string> {
  if (Array.isArray(node)) node.forEach((n) => keysOf(doc, n, seen, out))
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Json)) {
      if (k === '$ref' && typeof v === 'string' && v.startsWith('#/') && !seen.has(v)) {
        seen.add(v)
        keysOf(
          doc,
          v
            .slice(2)
            .split('/')
            .reduce<unknown>((o, p) => (o as Json | undefined)?.[p], doc),
          seen,
          out,
        )
      } else if (k !== '$ref') {
        out.add(k)
        keysOf(doc, v, seen, out)
      }
    }
  }
  return out
}

describe('OpenAPI from the Zod contracts (D-06a)', () => {
  it('GET /v1/docs/json lists the routes, with login.email and a candidate question contract free of answer keys', async () => {
    const res = await http(env.app).get('/v1/docs/json')
    expect(res.status).toBe(200)
    const doc = res.body as {
      openapi: string
      info: { title: string }
      paths: Record<string, Record<string, Json>>
      components: Json
    }
    expect(doc.openapi).toMatch(/^3\./)
    expect(doc.info.title).toBe('DIU Admission API')
    expect(doc.paths).toHaveProperty(['/v1/sessions/{id}/submit'])
    expect(doc.paths).toHaveProperty(['/v1/auth/login'])
    // D-18: public routes opt out of the global bearer requirement; refresh/logout use the cookie scheme; the rest inherit it.
    const sec = (path: string, m: string) => (doc.paths[path]![m] as { security?: unknown }).security
    expect(sec('/v1/auth/login', 'post')).toEqual([])
    expect(sec('/v1/health', 'get')).toEqual([])
    expect(sec('/v1/auth/2fa/setup', 'post')).toEqual([])
    expect(sec('/v1/invitations/{token}/accept', 'post')).toEqual([])
    expect(sec('/v1/auth/refresh', 'post')).toEqual([{ refreshCookieCandidate: [] }, { refreshCookieConsole: [] }])
    expect(sec('/v1/auth/logout', 'post')).toEqual([{ refreshCookieCandidate: [] }, { refreshCookieConsole: [] }, {}])
    expect(sec('/v1/exams', 'get')).toBeUndefined()
    const schemes = (doc.components as { securitySchemes: Record<string, { name?: string }> }).securitySchemes
    expect(schemes.refreshCookieCandidate?.name).toBe('rt_candidate')
    expect(schemes.refreshCookieConsole?.name).toBe('rt_console')
    expect(
      Object.keys(doc.paths).filter(
        (p) => p.startsWith('/v1/ws') || p.startsWith('/v1/metrics') || p.startsWith('/v1/docs'),
      ),
    ).toEqual([])
    const login = doc.paths['/v1/auth/login']!.post as { requestBody: { content: Record<string, { schema: unknown }> } }
    expect(keysOf(doc as unknown as Json, login.requestBody.content['application/json']!.schema)).toContain('email')
    // Contract-level guard for AGENTS.md rule 3: nothing a candidate can fetch carries the key or explanation.
    const q = doc.paths['/v1/sessions/{id}/questions/{index}']!.get
    const keys = keysOf(doc as unknown as Json, (q as { responses: unknown }).responses)
    expect(keys.size).toBeGreaterThan(3)
    expect([...keys].filter((k) => FORBIDDEN.has(k))).toEqual([])
  })

  it('serves the docs UI under a relaxed CSP only on /v1/docs, never on API routes', async () => {
    const ui = await env.app.inject({ method: 'GET', url: '/v1/docs/' })
    expect(ui.statusCode).toBe(200)
    expect(String(ui.headers['content-security-policy'])).toContain("script-src 'self'")
    expect(String(ui.headers['content-security-policy'])).not.toContain('upgrade-insecure-requests')
    const api = await env.app.inject({ method: 'GET', url: '/v1/health' })
    expect(String(api.headers['content-security-policy'])).toContain("default-src 'none'")
  })

  it('has no /v1/docs in production', async () => {
    const cfg = { ...testConfig(), isProd: true }
    expect(cfg.isProd).toBe(true)
    const ctx = createContext(cfg, 'test-prod')
    const app = await buildApp(ctx, { logger: false })
    try {
      await app.ready()
      const headers = { 'x-forwarded-for': '127.0.0.1', 'cf-connecting-ip': '203.0.113.1' }
      expect((await app.inject({ url: '/v1/metrics', headers, remoteAddress: '127.0.0.1' })).statusCode).toBe(404)
      expect((await app.inject({ url: '/v1/metrics', headers, remoteAddress: '192.0.2.1' })).statusCode).toBe(403)
      expect((await app.inject({ url: '/v1/auth/logout', method: 'POST' })).statusCode).toBe(403)
      for (const url of ['/v1/docs', '/v1/docs/', '/v1/docs/json'])
        expect((await app.inject({ method: 'GET', url })).statusCode).toBe(404)
    } finally {
      await app.close()
      await ctx.close()
    }
  })
})

import type { FastifyRequest } from 'fastify'

export function ok<T>(data: T, meta?: Record<string, unknown>) {
  return { data, ...(meta ? { meta } : {}), serverTime: new Date().toISOString() }
}

export type ClientApp = 'candidate' | 'console'
export function clientApp(req: FastifyRequest): ClientApp {
  return req.headers['x-client'] === 'console' ? 'console' : 'candidate'
}

export const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null)

/** Opaque cursor = base64url(JSON). */
export const encodeCursor = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url')
export function decodeCursor<T>(c: string | undefined): T | null {
  if (!c) return null
  try {
    return JSON.parse(Buffer.from(c, 'base64url').toString()) as T
  } catch {
    return null
  }
}

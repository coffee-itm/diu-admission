import { randomBytes } from 'node:crypto'
import { AppError } from '../lib/errors'
import type { Ctx } from './context'
import { K } from './keys'

const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`

/** Compare-and-delete: releases `key` only if it still holds `token` (never someone else's lock). */
export const releaseLock = (ctx: Ctx, key: string, token: string) =>
  ctx.redis.eval(RELEASE, 1, key, token).catch(() => undefined)

/**
 * Per-session mutex across API replicas (Valkey `SET NX PX`, released by compare-and-delete).
 * Serializes every read-modify-write of a session's hot state (seq, counters, offline state, deadline).
 *
 * NOT re-entrant: never call `finalizeSession` or another `withSessionLock` for the same session inside `fn`
 * (it would wait for itself until the timeout). Run finalize after the lock is released.
 */
export async function withSessionLock<T>(
  ctx: Ctx,
  sessionId: string,
  fn: () => Promise<T>,
  opts: { ttlMs?: number; waitMs?: number } = {},
): Promise<T> {
  const ttlMs = opts.ttlMs ?? 5000
  const waitMs = opts.waitMs ?? 3000
  const key = K.lock(sessionId)
  const token = randomBytes(12).toString('base64url')
  const deadline = Date.now() + waitMs
  while ((await ctx.redis.set(key, token, 'PX', ttlMs, 'NX')) !== 'OK') {
    if (Date.now() >= deadline) throw new AppError('CONFLICT', 'Session is busy, retry')
    await new Promise((r) => setTimeout(r, 15 + Math.random() * 10))
  }
  try {
    return await fn()
  } finally {
    await releaseLock(ctx, key, token)
  }
}

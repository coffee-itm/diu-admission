import { randomBytes } from 'node:crypto'
import { AppError } from '../lib/errors'
import type { Ctx } from './context'
import { K } from './keys'
import { sessionLockLost, sessionLockWait } from './metrics'

const RELEASE = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end`

const RENEW = `if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end`

/** Compare-and-delete: releases `key` only if it still holds `token` (never someone else's lock). */
export const releaseLock = (ctx: Ctx, key: string, token: string) =>
  ctx.redis.eval(RELEASE, 1, key, token).catch(() => undefined)

/**
 * Per-session mutex across API replicas (Valkey `SET NX PX`, released by compare-and-delete).
 * Serializes every read-modify-write of a session's hot state (seq, counters, offline state, deadline).
 * While `fn` runs the lease is renewed every ttlMs/2 (compare-and-pexpire); a holder that finds its lease gone is
 * logged and counted (`session_lock_lost_total`).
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
  const t0 = Date.now()
  const deadline = t0 + waitMs
  while ((await ctx.redis.set(key, token, 'PX', ttlMs, 'NX')) !== 'OK') {
    if (Date.now() >= deadline) throw new AppError('CONFLICT', 'Session is busy, retry')
    await new Promise((r) => setTimeout(r, 15 + Math.random() * 10))
  }
  const held = Date.now()
  sessionLockWait.observe((held - t0) / 1000)
  let lost = false
  let renewErrLogged = false
  const timer = setInterval(
    () => {
      ctx.redis.eval(RENEW, 1, key, token, ttlMs).then(
        (r) => {
          if (r === 1 || lost) return
          lost = true
          sessionLockLost.inc()
          ctx.log.error({ sessionId, heldMs: Date.now() - held }, 'session lock lost before fn finished')
        },
        (err: unknown) => {
          // Transient Valkey error: the next tick retries. Log once per hold so a run of failures leaves a trace.
          if (renewErrLogged) return
          renewErrLogged = true
          ctx.log.warn({ err, sessionId }, 'session lock renewal failed')
        },
      )
    },
    Math.max(1, Math.floor(ttlMs / 2)),
  )
  timer.unref()
  try {
    return await fn()
  } finally {
    clearInterval(timer)
    await releaseLock(ctx, key, token)
  }
}

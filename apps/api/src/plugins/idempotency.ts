import { createHash } from 'node:crypto'
import fp from 'fastify-plugin'
import { conflict, invalid } from '../lib/errors'
import { K } from '../core/keys'

declare module 'fastify' {
  interface FastifyContextConfig {
    /**
     * Honour the `Idempotency-Key` header on this route (§10.1). `hashBody: false` skips the body comparison, for routes that
     * are state-idempotent and whose retries legitimately carry a different body (submit). `pendingTtlSec` bounds how long a
     * concurrent duplicate is told "in progress" (default 60).
     */
    idempotent?: boolean | { hashBody?: boolean; pendingTtlSec?: number }
  }
  interface FastifyRequest {
    idem: { key: string; bodyHash: string; startedAt: number; pendingTtlSec: number } | null
  }
}

type Stored =
  | { state: 'pending'; bodyHash: string }
  | { state: 'done'; bodyHash: string; statusCode: number; payload: string; contentType: string | null }

const KEY_RE = /^[A-Za-z0-9_-]{8,128}$/
const stable = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(stable).join(',')}]`
    : v && typeof v === 'object'
      ? `{${Object.keys(v)
          .sort()
          .map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`)
          .join(',')}}`
      : (JSON.stringify(v) ?? 'null')
const hash = (s: string) => createHash('sha256').update(s).digest('hex')

/**
 * `Idempotency-Key` (§10.1): a retry with the same key replays the first response instead of running the handler again.
 * Scoped per actor + route + params; a pending key makes a concurrent duplicate fail fast with 409.
 */
export default fp(async (app) => {
  app.decorateRequest('idem', null)

  app.addHook('preHandler', async (req, reply) => {
    const cfg = req.routeOptions.config.idempotent
    if (!cfg) return
    const { hashBody = true, pendingTtlSec = 60 } = cfg === true ? {} : cfg
    const header = req.headers['idempotency-key']
    if (header === undefined) return
    if (typeof header !== 'string' || !KEY_RE.test(header))
      throw invalid('Idempotency-Key must be 8-128 characters of A-Z a-z 0-9 _ -')
    const key = K.idem(req.actor?.id ?? 'anon', req.method, req.routeOptions.url ?? req.url, stable(req.params), header)
    const bodyHash = hashBody ? hash(stable(req.body)) : ''
    const redis = app.ctx.redis
    for (let attempt = 0; attempt < 2; attempt++) {
      if (
        (await redis.set(
          key,
          JSON.stringify({ state: 'pending', bodyHash } satisfies Stored),
          'EX',
          pendingTtlSec,
          'NX',
        )) === 'OK'
      ) {
        req.idem = { key, bodyHash, startedAt: Date.now(), pendingTtlSec }
        return
      }
      const raw = await redis.get(key)
      if (!raw) continue // expired between SET and GET: try to claim it again
      const s = JSON.parse(raw) as Stored
      if (s.state === 'pending') throw conflict('Request in progress')
      if (s.bodyHash !== bodyHash) throw conflict('Idempotency-Key reused with a different body')
      reply.status(s.statusCode).header('idempotency-replayed', 'true')
      if (s.contentType) reply.header('content-type', s.contentType)
      return reply.send(s.payload)
    }
    throw conflict('Request in progress')
  })

  app.addHook('onSend', async (req, reply, payload) => {
    const i = req.idem
    if (!i) return payload
    req.idem = null
    const code = reply.statusCode
    const elapsed = Date.now() - i.startedAt
    if (elapsed > i.pendingTtlSec * 1000)
      req.log.warn(
        { key: i.key, elapsedMs: elapsed },
        'idempotent handler outlived its pending TTL; a duplicate may have run',
      )
    // 2xx and 4xx are final answers. 5xx and transient 4xx (timeout, "being finalized, retry", rate limit) free the key for a retry.
    const final =
      typeof payload === 'string' &&
      ((code >= 200 && code < 300) || (code >= 400 && code < 500 && ![408, 409, 429].includes(code)))
    // Bookkeeping must never turn a completed request into a failure: on a Valkey error the key just expires (pending TTL).
    try {
      if (final) {
        const contentType = reply.getHeader('content-type')
        const stored: Stored = {
          state: 'done',
          bodyHash: i.bodyHash,
          statusCode: code,
          payload,
          contentType: typeof contentType === 'string' ? contentType : null,
        }
        await app.ctx.redis.set(i.key, JSON.stringify(stored), 'EX', 86400)
      } else await app.ctx.redis.del(i.key)
    } catch (err) {
      req.log.warn({ err, key: i.key }, 'idempotency key bookkeeping failed')
    }
    return payload
  })
})

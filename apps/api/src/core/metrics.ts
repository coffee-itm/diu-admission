import client from 'prom-client'

// Shared registry: lives in core (prom-client only, no Fastify) so the worker can import withSessionLock without
// dragging HTTP code. `plugins/metrics.ts` scrapes it at /v1/metrics; the worker registers the two session-lock
// metrics in its own registry too (a metric may belong to several registries), so worker-side finalizes are counted.
export const registry = new client.Registry()
export const sessionLockLost = new client.Counter({
  name: 'session_lock_lost_total',
  help: 'withSessionLock holders whose lease expired or was taken before they finished',
  registers: [registry],
})
export const sessionLockWait = new client.Histogram({
  name: 'session_lock_wait_seconds',
  help: 'Time spent waiting to acquire a session lock',
  buckets: [0.001, 0.005, 0.015, 0.05, 0.15, 0.5, 1, 3],
  registers: [registry],
})

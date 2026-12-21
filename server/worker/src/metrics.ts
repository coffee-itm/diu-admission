import { createServer } from 'node:http'
import type { Queue } from 'bullmq'
import client from 'prom-client'
import { sessionLockLost, sessionLockWait, type Ctx } from '@diu/api/core'

// Worker metrics for Prometheus (§19): queue depth + failures, scraped on the internal network only.
const registry = new client.Registry()
client.collectDefaultMetrics({ register: registry, prefix: 'worker_' })
// Session-lock health (D-08) from worker-run finalizes (expiry sweep, queued policy decisions).
registry.registerMetric(sessionLockLost)
registry.registerMetric(sessionLockWait)
export const queueDepth = new client.Gauge({
  name: 'queue_jobs',
  help: 'BullMQ jobs by queue and state',
  labelNames: ['queue', 'state'],
  registers: [registry],
})
export const finalizeJobFailed = new client.Counter({
  name: 'finalize_job_failed_total',
  help: 'finalizeSession jobs that exhausted their attempts (a terminate decision not applied)',
  registers: [registry],
})

// §19 alert inputs that aren't request metrics: backup freshness, exam window, replica health.
const backupLast = new client.Gauge({
  name: 'backup_last_success_timestamp_seconds',
  help: 'Unix time of the last successful dump (0 = never)',
  registers: [registry],
})
const examsLive = new client.Gauge({
  name: 'exams_live',
  help: 'Exams currently in status live (exam window → hourly dumps)',
  registers: [registry],
})
const replicaConfigured = new client.Gauge({
  name: 'replica_configured',
  help: '1 when REPLICA_DATABASE_URL is set',
  registers: [registry],
})
const replicaUp = new client.Gauge({
  name: 'replica_up',
  help: 'Last replicaHealth check reached the replica',
  registers: [registry],
})
const replicaLag = new client.Gauge({
  name: 'replica_lag_seconds',
  help: 'Logical replication lag',
  registers: [registry],
})
const replicaWal = new client.Gauge({
  name: 'replica_retained_wal_bytes',
  help: 'WAL retained on the primary for the replica slot',
  registers: [registry],
})
const replicaParity = new client.Gauge({
  name: 'replica_schema_parity',
  help: '1 when primary and replica columns match',
  registers: [registry],
})

async function collectOps(ctx: Ctx) {
  const [last, health, live] = await Promise.all([
    ctx.redis.get('diu:backup:last'),
    ctx.redis.get('diu:replica:health'),
    ctx.sql<{ n: number }[]>`select count(*)::int as n from app.exams where status = 'live'`,
  ])
  backupLast.set(last ? Math.floor(Date.parse(last) / 1000) || 0 : 0)
  examsLive.set(live[0]?.n ?? 0)
  replicaConfigured.set(process.env.REPLICA_DATABASE_URL ? 1 : 0)
  const h = health
    ? (JSON.parse(health) as {
        replicaUp?: boolean
        lagSec?: number | null
        slot?: { retainedMb?: number } | null
        schemaParity?: boolean
      })
    : null
  replicaUp.set(h?.replicaUp ? 1 : 0)
  if (h?.lagSec != null) replicaLag.set(h.lagSec)
  replicaWal.set((h?.slot?.retainedMb ?? 0) * 1048576)
  replicaParity.set(h?.schemaParity === false ? 0 : 1)
}

export function startMetrics(port: number, queues: Record<string, Queue>, ctx: Ctx) {
  const server = createServer(async (req, res) => {
    if (req.url !== '/metrics') return res.writeHead(404).end()
    for (const [name, q] of Object.entries(queues)) {
      const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed')
      for (const [state, n] of Object.entries(c)) queueDepth.set({ queue: name, state }, n)
    }
    await collectOps(ctx).catch(() => undefined)
    res.writeHead(200, { 'content-type': registry.contentType }).end(await registry.metrics())
  })
  server.listen(port, process.env.HOST ?? '0.0.0.0')
  return server
}

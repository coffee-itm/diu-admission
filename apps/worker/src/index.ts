import { Worker, type Job } from 'bullmq'
import { eq, notifications, sql } from '@diu/db'
import { renderEmail } from '@diu/email'
import {
  advanceExamStatuses,
  createContext,
  executeRelease,
  expireOverdue,
  runFinalizeJob,
  flushDirty,
  flushServed,
  loadConfig,
  markOffline,
  QUEUE_NAMES,
  redisFromUrl,
  releaseOverdue,
  anchorAudit,
  analyseClosedExams,
  purgeRetention,
  backfillEmbeddings,
  replicaHealth,
  refreshAnalytics,
  type EmailJob,
} from '@diu/api/core'
import { startMetrics, queueDepth, finalizeJobFailed } from './metrics'
import { createTransport } from './smtp'

// BullMQ processors (§5.1). Scales independently of the API: `--scale worker=N`. Repeatable jobs are
// de-duplicated by BullMQ, so N workers never double-run a sweep.
const config = loadConfig()
const ctx = createContext(config, 'worker')
const connection = redisFromUrl(config.VALKEY_URL, { maxRetriesPerRequest: null })
const prefix = 'diu:bull'
const transport = createTransport(config)

const email = new Worker<EmailJob>(
  QUEUE_NAMES.email,
  async (job: Job<EmailJob>) => {
    const { subject, html, text } = await renderEmail(job.data.template, job.data.data)
    try {
      const info = await transport.sendMail({ from: config.EMAIL_FROM, to: job.data.to, subject, html, text })
      await ctx.db
        .update(notifications)
        .set({
          status: 'sent',
          providerId: String(info.messageId ?? ''),
          attempts: job.attemptsMade + 1,
          lastError: null,
        })
        .where(eq(notifications.id, job.data.notificationId))
      if (config.EMAIL_DRIVER === 'console')
        ctx.log.info({ template: job.data.template, subject }, 'email (console driver)')
    } catch (err) {
      const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1)
      await ctx.db
        .update(notifications)
        .set({
          status: final ? 'failed' : 'queued',
          attempts: job.attemptsMade + 1,
          lastError: (err as Error).message.slice(0, 500),
        })
        .where(eq(notifications.id, job.data.notificationId))
      throw err
    }
  },
  { connection, prefix, concurrency: 5, limiter: { max: config.EMAIL_RATE_PER_MIN, duration: 60_000 } },
)

const release = new Worker<{ examId: string }>(
  QUEUE_NAMES.release,
  async (job) => executeRelease(ctx, job.data.examId, null),
  { connection, prefix, concurrency: 1 },
)

type MaintenanceJob =
  | 'flushSessions'
  | 'flushServed'
  | 'expireSessions'
  | 'offlineSweep'
  | 'releaseSweep'
  | 'examStatus'
  | 'auditAnchor'
  | 'postExamAnalysis'
  | 'purgeRetention'
  | 'embedBackfill'
  | 'replicaHealth'
  | 'refreshAnalytics'
  | 'finalizeSession'
const maintenance = new Worker<unknown, unknown, MaintenanceJob>(
  QUEUE_NAMES.maintenance,
  async (job) => {
    switch (job.name) {
      case 'flushSessions':
        return flushDirty(ctx)
      case 'flushServed':
        return flushServed(ctx)
      case 'expireSessions':
        return expireOverdue(ctx)
      case 'offlineSweep':
        return markOffline(ctx)
      case 'releaseSweep':
        return releaseOverdue(ctx)
      case 'examStatus':
        return advanceExamStatuses(ctx)
      case 'auditAnchor':
        return anchorAudit(ctx).then((a) => a?.id ?? null)
      case 'postExamAnalysis':
        return analyseClosedExams(ctx)
      case 'purgeRetention':
        return purgeRetention(ctx)
      case 'embedBackfill':
        return backfillEmbeddings(ctx)
      case 'replicaHealth':
        return replicaHealth(ctx)
      case 'refreshAnalytics':
        return refreshAnalytics(ctx)
      case 'finalizeSession': {
        // D-14: a terminate/disqualify decision that hit CONFLICT inline; a throw here retries with backoff.
        return runFinalizeJob(ctx, job.data as Parameters<typeof runFinalizeJob>[1])
      }
    }
  },
  { connection, prefix, concurrency: 4 },
)

const every = (name: MaintenanceJob, ms: number) =>
  ctx.queues.maintenance.upsertJobScheduler(
    name,
    { every: ms },
    { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  )
await every('flushSessions', config.FLUSH_INTERVAL_MS)
await every('expireSessions', 15_000)
await every('flushServed', 30_000)
await every('offlineSweep', 5_000)
await every('releaseSweep', 60_000)
await every('examStatus', 30_000)
await every('auditAnchor', 3600_000)
await every('postExamAnalysis', 5 * 60_000)
await every('purgeRetention', 24 * 3600_000)
await every('embedBackfill', 10 * 60_000)
await every('refreshAnalytics', 60_000)
if (process.env.REPLICA_DATABASE_URL) await every('replicaHealth', 60_000)
const metricsServer = startMetrics(Number(process.env.WORKER_METRICS_PORT ?? 9464), ctx.queues, ctx)

for (const w of [email, release, maintenance]) {
  w.on('failed', (job, err) => {
    ctx.log.warn({ queue: w.name, job: job?.name, attempts: job?.attemptsMade, err: err.message }, 'job failed')
    // D-14: an exhausted finalize job means a terminate decision was never applied; needs a human.
    if (job?.name === 'finalizeSession' && job.attemptsMade >= (job.opts.attempts ?? 1)) {
      finalizeJobFailed.inc()
      ctx.log.error(
        { jobId: job.id, sessionId: (job.data as { sessionId?: string }).sessionId, err: err.message },
        'finalizeSession job exhausted its attempts',
      )
    }
  })
  w.on('error', (err) => ctx.log.error({ err }, 'worker error'))
}
const hb = setInterval(() => void ctx.redis.set('diu:worker:heartbeat', String(Date.now()), 'EX', 120), 10_000)
void ctx.redis.set('diu:worker:heartbeat', String(Date.now()), 'EX', 120)
await ctx.db.execute(sql`select 1`)
ctx.log.info('worker started')

const shutdown = async () => {
  clearInterval(hb)
  metricsServer.close()
  void queueDepth
  await Promise.allSettled([email.close(), release.close(), maintenance.close()])
  // Final flush so no hot answers are left behind.
  await flushDirty(ctx).catch(() => undefined)
  connection.disconnect()
  transport.close()
  await ctx.close()
  process.exit(0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())

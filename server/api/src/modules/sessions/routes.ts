import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { and, desc, eq, exams, sessions } from '@diu/db'
import { proctorSnapshots } from '@diu/db'
import { qsBool } from '@diu/schemas'
import { renderInPool } from '../../lib/renderPool'
import { candidateQuestion, restStateBody, sessionState, startSessionBody, startSessionResponse } from '@diu/schemas'
import { finalizeOrQueue, finalizeSession, getPendingFinal } from '../../core/finalize'
import { K } from '../../core/keys'
import { withSessionLock } from '../../core/sessionLock'
import {
  ensureHot,
  isPastGrace,
  openEnvelope,
  PendingDecisionError,
  processMessages,
  questionContent,
  questionForCandidate,
  recordClientEvent,
} from '../../core/sessions'
import { AppError } from '../../lib/errors'
import { ok } from '../../lib/http'
import { buildState, loadOwnedSession, startOrResume, verifySeb } from './service'

const envelope = <T extends z.ZodType>(data: T) => z.object({ data, serverTime: z.string() })
const QUESTION_FETCH_PER_MIN = 60

const routes: FastifyPluginAsyncZod = async (app) => {
  const ctx = app.ctx

  app.post(
    '/sessions',
    {
      onRequest: app.requireCandidate,
      schema: { body: startSessionBody, response: { 200: envelope(startSessionResponse) } },
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
    },
    async (req) => ok(await startOrResume(ctx, req, req.body)),
  )

  app.get(
    '/sessions/current',
    {
      onRequest: app.requireCandidate,
      schema: { querystring: z.object({ exam: z.uuid().optional() }), response: { 200: envelope(sessionState) } },
    },
    async (req) => {
      const conds = [eq(sessions.candidateId, req.actor!.id)]
      if (req.query.exam) conds.push(eq(sessions.examId, req.query.exam))
      const [s] = await ctx.db
        .select({ id: sessions.id })
        .from(sessions)
        .where(and(...conds))
        .orderBy(desc(sessions.startedAt))
        .limit(1)
      if (!s) throw new AppError('NOT_FOUND', 'No exam session')
      const meta = await loadOwnedSession(ctx, s.id, req.actor!.id)
      return ok(await buildState(ctx, s.id, meta))
    },
  )

  // §11.2 — one question per request; the response schema has no key/explanation fields.
  app.get(
    '/sessions/:id/questions/:index',
    {
      onRequest: app.requireCandidate,
      schema: {
        params: z.object({ id: z.uuid(), index: z.coerce.number().int().min(0).max(1000) }),
        response: { 200: envelope(candidateQuestion) },
      },
    },
    async (req) => {
      const meta = await loadOwnedSession(ctx, req.params.id, req.actor!.id)
      if (meta.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This exam session has ended')
      if (isPastGrace(meta)) {
        await finalizeSession(ctx, req.params.id, 'expired', 'deadline')
        throw new AppError('SESSION_EXPIRED', 'Time is up')
      }
      const [exam] = await ctx.db
        .select({ profile: exams.securityProfile, key: exams.sebConfigKeyEnc, renderMode: exams.renderMode })
        .from(exams)
        .where(eq(exams.id, meta.examId))
      if (exam?.profile === 'LAB' && !verifySeb(ctx, req, exam.key))
        throw new AppError('SEB_REQUIRED', 'Open this exam in Safe Exam Browser')
      // Detector #18: paper scraping.
      const minute = Math.floor(Date.now() / 60_000)
      const n = await ctx.redis.incr(K.qrate(req.params.id, minute))
      if (n === 1) await ctx.redis.expire(K.qrate(req.params.id, minute), 120)
      if (n > QUESTION_FETCH_PER_MIN) {
        if (n === QUESTION_FETCH_PER_MIN + 1) {
          const d = await withSessionLock(ctx, req.params.id, async () =>
            recordClientEvent(ctx, req.params.id, await ensureHot(ctx, req.params.id), {
              type: 'scrape_suspected',
              data: { perMinute: n },
              source: 'server',
            }),
          )
          if (d.terminate) await finalizeOrQueue(ctx, req.params.id, d.terminate.status, d.terminate.reason)
        }
        throw new AppError('RATE_LIMITED', 'Slow down')
      }
      return ok(
        await questionForCandidate(ctx, req.params.id, req.params.index, { imageMode: exam?.renderMode === 'image' }),
      )
    },
  )

  // R-047 — render_mode = image: PNG with the watermark baked in; counts against the same scrape limit.
  app.get(
    '/sessions/:id/questions/:index/image',
    {
      onRequest: app.requireCandidate,
      schema: {
        params: z.object({ id: z.uuid(), index: z.coerce.number().int().min(0).max(1000) }),
        querystring: z.object({ dark: qsBool.optional() }),
      },
    },
    async (req, reply) => {
      const meta = await loadOwnedSession(ctx, req.params.id, req.actor!.id)
      if (meta.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This exam session has ended')
      const minute = Math.floor(Date.now() / 60_000)
      if ((await ctx.redis.incr(K.qrate(req.params.id, minute))) > QUESTION_FETCH_PER_MIN * 2)
        throw new AppError('RATE_LIMITED', 'Slow down')
      const c = await questionContent(ctx, req.params.id, req.params.index)
      const png = await renderInPool(
        {
          ...c,
          watermark: `C-${meta.candidateId.slice(-6).toUpperCase()} · S-${req.params.id.slice(-6).toUpperCase()}`,
          dark: req.query.dark,
        },
        ctx.config.RENDER_WORKERS,
        ctx.config.RENDER_QUEUE_MAX,
      )
      reply.header('content-type', 'image/png').header('cache-control', 'private, no-store')
      return reply.send(png)
    },
  )

  // R-046 — webcam snapshot upload (presigned PUT to object storage) + flags.
  app.post(
    '/sessions/:id/snapshots/presign',
    {
      onRequest: app.requireCandidate,
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        params: z.object({ id: z.uuid() }),
        body: z.object({
          flags: z
            .array(z.enum(['no_face', 'multi_face', 'phone', 'looking_away']))
            .max(4)
            .default([]),
        }),
      },
    },
    async (req) => {
      const meta = await loadOwnedSession(ctx, req.params.id, req.actor!.id)
      if (meta.status !== 'active') throw new AppError('SESSION_TERMINATED', 'This exam session has ended')
      const takenAt = new Date()
      const key = `snapshots/${meta.examId}/${req.params.id}/${takenAt.getTime()}.jpg`
      const url = await ctx.storage.presignPut(key, 'image/jpeg', 120)
      await ctx.db
        .insert(proctorSnapshots)
        .values({ sessionId: req.params.id, takenAt, objectKey: key, flags: req.body.flags })
      return ok({ url, key })
    },
  )

  // REST fallback for the WebSocket channel (§10.3): same signed messages, same processing.
  const restState = async (
    sessionId: string,
    candidateId: string,
    ip: string,
    messages: Array<{ p: string; mac: string }>,
  ) => {
    let terminate: { reason: string; status: 'terminated' | 'disqualified' } | undefined
    let lastSeq = 0
    try {
      const r = await withSessionLock(ctx, sessionId, async () => {
        const meta = await loadOwnedSession(ctx, sessionId, candidateId)
        lastSeq = meta.lastSeq
        const msgs = messages.map((m) => openEnvelope(meta, m)).sort((a, b) => a.seq - b.seq)
        const res = await processMessages(ctx, sessionId, meta, msgs, ip)
        terminate = res.terminate
        return { acks: res.acks, out: res.out, lastSeq: meta.lastSeq }
      })
      // Only claim `terminated` once finalize ran; if it was queued (CONFLICT) the next call after the worker finalizes gets 410.
      const fin = terminate ? await finalizeOrQueue(ctx, sessionId, terminate.status, terminate.reason) : undefined
      return {
        acks: r.acks,
        messages: terminate && fin ? [...r.out, { t: 'terminated' as const, reason: terminate.reason }] : r.out,
        lastSeq: r.lastSeq,
      }
    } catch (e) {
      if (e instanceof AppError && e.code === 'SESSION_EXPIRED')
        await finalizeSession(ctx, sessionId, 'expired', 'deadline')
      // D-24: a pending policy decision (its job may be lost): apply it now, outside the lock (not re-entrant). Busy/vanished -> the 409.
      if (e instanceof PendingDecisionError) {
        const p = await getPendingFinal(ctx, sessionId)
        const fin = p ? await finalizeOrQueue(ctx, sessionId, p.status, p.reason) : undefined
        if (fin) {
          // Report what was stored (a stronger decision or another finalizer may have won), as WS hello does.
          const [row] = await ctx.db
            .select({ status: sessions.status, reason: sessions.terminatedReason })
            .from(sessions)
            .where(eq(sessions.id, sessionId))
          const st = row?.status ?? fin.status
          const msg =
            st === 'submitted' || st === 'expired'
              ? { t: 'submitted' as const, reason: st }
              : { t: 'terminated' as const, reason: row?.reason ?? st }
          return { acks: [], messages: [msg], lastSeq }
        }
      }
      throw e
    }
  }
  app.patch(
    '/sessions/:id/state',
    {
      onRequest: app.requireCandidate,
      schema: { params: z.object({ id: z.uuid() }), body: restStateBody },
      config: { rateLimit: { max: 240, timeWindow: '1 minute' } },
    },
    async (req) => ok(await restState(req.params.id, req.actor!.id, req.ip, req.body.messages)),
  )
  app.post(
    '/sessions/:id/events',
    {
      onRequest: app.requireCandidate,
      schema: { params: z.object({ id: z.uuid() }), body: restStateBody },
      config: { rateLimit: { max: 120, timeWindow: '1 minute' } },
    },
    async (req) => ok(await restState(req.params.id, req.actor!.id, req.ip, req.body.messages)),
  )

  // §11.5 / F-TS-07 — idempotent: a second submit returns { submitted: true }.
  app.post(
    '/sessions/:id/submit',
    {
      onRequest: app.requireCandidate,
      // finalize is state-idempotent and a retry re-drains the client queue, so the body is not compared; pending TTL < 30 s grace.
      config: { idempotent: { hashBody: false, pendingTtlSec: 15 } },
      schema: {
        params: z.object({ id: z.uuid() }),
        body: z.object({ messages: restStateBody.shape.messages.optional() }).default({}),
      },
    },
    async (req) => {
      let meta = await loadOwnedSession(ctx, req.params.id, req.actor!.id)
      if (meta.status === 'active' && req.body.messages?.length) {
        const messages = req.body.messages
        await withSessionLock(ctx, req.params.id, async () => {
          meta = await loadOwnedSession(ctx, req.params.id, req.actor!.id)
          if (meta.status !== 'active') return
          const msgs = messages.map((m) => openEnvelope(meta, m)).sort((a, b) => a.seq - b.seq)
          try {
            await processMessages(ctx, req.params.id, meta, msgs, req.ip)
          } catch (e) {
            // A pending policy decision or an expired session is finalized below. Never hide persistence or
            // validation failures: finalizing without the pending answers would lose them.
            if (
              !(e instanceof PendingDecisionError) &&
              !(e instanceof AppError && (e.code === 'SESSION_EXPIRED' || e.code === 'SESSION_TERMINATED'))
            )
              throw e
          }
        })
      }
      const r =
        meta.status === 'active' || meta.status === 'finalizing'
          ? await finalizeSession(ctx, req.params.id, isPastGrace(meta) ? 'expired' : 'submitted')
          : { status: meta.status }
      const [exam] = await ctx.db.select({ releaseAt: exams.releaseAt }).from(exams).where(eq(exams.id, meta.examId))
      return ok({ submitted: true, status: r.status, releaseAt: exam?.releaseAt?.toISOString() ?? null })
    },
  )

  void ensureHot
}
export default routes

import type { FastifyPluginAsync } from 'fastify'
import type { WebSocket } from 'ws'
import { z } from 'zod'
import { authorize } from '@diu/domain'
import { eq, sessions } from '@diu/db'
import { signedEnvelope, wsHello, type ServerMessage } from '@diu/schemas'
import { allowedOrigins } from '../../config'
import { finalizeOrQueue, finalizeSession, getPendingFinal } from '../../core/finalize'
import { K } from '../../core/keys'
import { withSessionLock } from '../../core/sessionLock'
import {
  checkReconnect,
  ensureHot,
  isPastGrace,
  openEnvelope,
  processMessages,
  publishToSession,
  recordClientEvent,
  remainingFor,
  type HotMeta,
} from '../../core/sessions'
import { hmacB64url, randomToken, safeEqual } from '../../lib/crypto'
import { AppError } from '../../lib/errors'
import type { AccessClaims } from '../../lib/jwt'
import { loadActor } from '../../plugins/auth'
import { wsAckLatency, wsConnections } from '../../plugins/metrics'
import { addTo, consoleSockets, examSockets, removeFrom } from './fanout'

/** Retryable close code: the candidate client reconnects (it only gives up on 4000/4001/4410) and replays pending messages. */
const RETRY_CLOSE = 4009
const isRetryable = (e: unknown) => !(e instanceof AppError) || e.code === 'CONFLICT'

const send = (ws: WebSocket, m: ServerMessage) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(m))

const routes: FastifyPluginAsync = async (app) => {
  const ctx = app.ctx
  const origins = new Set(allowedOrigins(ctx.config))
  const originOk = (o: string | undefined) => (o === undefined ? !ctx.config.isProd : origins.has(o))

  // Exam channel (§10.3).
  app.get(
    '/ws',
    { websocket: true, schema: { hide: true }, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } },
    (socket, req) => {
      if (!originOk(req.headers.origin)) return socket.close(4003, 'origin')
      wsConnections.inc({ channel: 'exam' })
      let sessionId: string | null = null
      let meta: HotMeta | null = null
      const token = randomToken(12)
      let chain = Promise.resolve()
      const helloTimer = setTimeout(() => !sessionId && socket.close(4002, 'hello timeout'), 10_000)

      const fail = (code: string, message: string, close = 4400) => {
        socket.send(JSON.stringify({ t: 'error', code, message } satisfies ServerMessage))
        socket.close(close, code)
      }

      // D-12: tell the candidate the true outcome (from Postgres, not Valkey) before closing with 4410.
      const endedMsg = async (sid: string, hot: string): Promise<ServerMessage> => {
        const [r] = await ctx.db
          .select({ status: sessions.status, reason: sessions.terminatedReason })
          .from(sessions)
          .where(eq(sessions.id, sid))
          .catch(() => [])
        const st = r?.status ?? hot
        return st === 'submitted' || st === 'expired'
          ? { t: 'submitted', reason: st }
          : { t: 'terminated', reason: r?.reason ?? st }
      }
      const ended = async (sid: string, hot: string) => {
        // Outcome only, no error frame: the client's error handler would overwrite the real reason/outcome.
        send(socket, await endedMsg(sid, hot))
        socket.close(4410, 'ended')
      }

      // D-21: finalize as expired (a stronger pending decision may win); undefined = busy (CONFLICT), caller retries.
      const expireNow = (sid: string) =>
        finalizeSession(ctx, sid, 'expired', 'deadline').catch((e: unknown) => {
          if (e instanceof AppError && e.code === 'CONFLICT') return undefined
          throw e
        })

      const onHello = async (raw: unknown) => {
        const h = wsHello.safeParse(raw)
        if (!h.success) return fail('VALIDATION_FAILED', 'Bad hello')
        const claims = await ctx.jwt.verify<AccessClaims>(h.data.token, 'access')
        if (!claims || claims.role !== 'candidate') return fail('UNAUTHENTICATED', 'Sign in again', 4401)
        const m = await ensureHot(ctx, h.data.sessionId).catch(() => null)
        if (!m || m.candidateId !== claims.sub) return fail('NOT_FOUND', 'Session not found', 4404)
        if (m.status === 'finalizing') return fail('CONFLICT', 'Session is being finalized, retry', RETRY_CLOSE)
        if (m.status !== 'active') return ended(h.data.sessionId, m.status)
        if (isPastGrace(m)) {
          // D-21: tell the candidate the real outcome (a pending decision may win over `expired`); busy -> retry.
          const r = await expireNow(h.data.sessionId)
          if (!r) return fail('CONFLICT', 'Session is being finalized, retry', RETRY_CLOSE)
          return ended(h.data.sessionId, r.status)
        }
        // D-19: a policy decision is waiting to be applied (its job may have been lost): apply it now, or re-queue it.
        const pend = await getPendingFinal(ctx, h.data.sessionId)
        if (pend) {
          const r = await finalizeOrQueue(ctx, h.data.sessionId, pend.status, pend.reason)
          if (!r) return fail('CONFLICT', 'Session is being finalized, retry', RETRY_CLOSE)
          return ended(h.data.sessionId, r.status)
        }
        // Offline log (§12.5): only trusted to make the gap LONGER, and only if its HMAC verifies.
        let clientGapSec: number | null = null
        if (h.data.offlineLog?.entries.length) {
          const mac = hmacB64url(Buffer.from(m.key, 'base64url'), JSON.stringify(h.data.offlineLog.entries))
          if (safeEqual(mac, h.data.offlineLog.mac))
            clientGapSec = Math.round(
              Math.max(...h.data.offlineLog.entries.map((e) => e.onlineAt - e.offlineAt)) / 1000,
            )
        }
        const sid = h.data.sessionId
        type HelloOutcome =
          | { kind: 'dq'; gapSec: number; limitSec: number }
          | { kind: 'ended'; status: string }
          | { kind: 'term'; status: 'terminated' | 'disqualified'; reason: string }
          | { kind: 'ok'; m: HotMeta; out: ServerMessage[] }
        const outcome = await withSessionLock<HelloOutcome>(ctx, sid, async () => {
          const fm = await ensureHot(ctx, sid)
          if (fm.status === 'finalizing') throw new AppError('CONFLICT', 'Session is being finalized, retry')
          if (fm.status !== 'active') return { kind: 'ended', status: fm.status }
          const rc = await checkReconnect(ctx, sid, fm, clientGapSec)
          if (rc.decision === 'disqualified') return { kind: 'dq', gapSec: rc.gapSec, limitSec: fm.reconnectLimitSec }
          // Detector #13: single active socket. A second hello kicks the old socket; a different device is a violation.
          const prevSocket = await ctx.redis.get(K.socket(sid))
          await ctx.redis.set(K.socket(sid), token, 'PX', 20_000)
          await publishToSession(ctx, sid, { t: 'kicked', except: token })
          const out: ServerMessage[] = []
          if (prevSocket && fm.deviceId && fm.deviceId !== h.data.deviceId) {
            const d = await recordClientEvent(ctx, sid, fm, {
              type: 'multi_device',
              data: { source: 'ws' },
              source: 'server',
            })
            out.push(...d.out)
            if (d.terminate) return { kind: 'term', status: d.terminate.status, reason: d.terminate.reason }
          }
          if (fm.deviceId !== h.data.deviceId) await ctx.redis.hset(K.meta(sid), 'deviceId', h.data.deviceId)
          // Detector #14: network change (flag only).
          if (fm.ip && fm.ip !== req.ip) {
            await recordClientEvent(ctx, sid, fm, {
              type: 'network_change',
              data: { from: fm.ip, to: req.ip },
              source: 'server',
            })
          }
          await ctx.redis
            .multi()
            .hset(K.meta(sid), { ip: req.ip, lastHb: String(Date.now()) })
            .zadd(K.active, Date.now(), sid)
            .exec()
          return { kind: 'ok', m: fm, out }
        }).catch((e: unknown) => {
          const code = e instanceof AppError ? e.code : 'INTERNAL'
          if (!(e instanceof AppError)) req.log.error({ err: e }, 'ws hello failed')
          return { kind: 'err' as const, code, message: e instanceof AppError ? e.message : 'Try again' }
        })
        if (outcome.kind === 'err') return fail(outcome.code, outcome.message, RETRY_CLOSE)
        if (outcome.kind === 'ended') return ended(sid, outcome.status)
        if (outcome.kind === 'dq') {
          await finalizeOrQueue(ctx, sid, 'disqualified', `Offline ${outcome.gapSec}s > limit ${outcome.limitSec}s`)
          return fail('RECONNECT_WINDOW_EXCEEDED', 'You were offline longer than allowed', 4410)
        }
        // Registered only after the locked part succeeded.
        sessionId = sid
        meta = outcome.kind === 'ok' ? outcome.m : await ensureHot(ctx, sid)
        clearTimeout(helloTimer)
        addTo(examSockets, sid, { ws: socket, token })
        if (outcome.kind === 'term') {
          // Queued for the worker (finalize busy): don't leave a welcome-less socket behind, the client reconnects.
          if (!(await finalizeOrQueue(ctx, sid, outcome.status, outcome.reason)))
            fail('CONFLICT', 'Session is being finalized, retry', RETRY_CLOSE)
          return
        }
        const { m: hm, out } = outcome
        send(socket, {
          t: 'welcome',
          serverTime: new Date().toISOString(),
          deadline: new Date(hm.deadline).toISOString(),
          lastSeq: hm.lastSeq,
          remaining: await remainingFor(ctx, sid, hm),
        })
        for (const o of out) send(socket, o)
      }

      let poisoned = false
      const onMessage = async (raw: unknown) => {
        if (poisoned) return
        const env = signedEnvelope.safeParse(raw)
        if (!env.success || !sessionId || !meta) return fail('VALIDATION_FAILED', 'Bad message')
        const started = performance.now()
        let seq = 0
        let terminate: { reason: string; status: 'terminated' | 'disqualified' } | undefined
        try {
          const sid = sessionId
          // Parse before locking so a nack carries the real seq (the session key never changes).
          const msg = openEnvelope(meta, env.data)
          seq = msg.seq
          await withSessionLock(ctx, sid, async () => {
            // Re-read the whole hot state: staff/REST/another replica may have changed seq, counters, deadline…
            meta = await ensureHot(ctx, sid)
            const res = await processMessages(ctx, sid, meta, [msg], req.ip)
            for (const a of res.acks) send(socket, { t: 'ack', seq: a })
            for (const o of res.out) send(socket, o)
            terminate = res.terminate
          })
          if (terminate) await finalizeOrQueue(ctx, sessionId, terminate.status, terminate.reason)
        } catch (e) {
          if (isRetryable(e)) {
            // Lock timeout or transient fault (DB/Valkey): never ack/skip this seq. Drop everything queued behind it
            // and force a reconnect so the client replays from welcome.lastSeq.
            poisoned = true
            if (!(e instanceof AppError)) req.log.error({ err: e, sessionId, seq }, 'ws message failed')
            send(socket, { t: 'nack', seq, code: e instanceof AppError ? e.code : 'INTERNAL' })
            socket.close(RETRY_CLOSE, 'retry')
          } else if (e instanceof AppError) {
            send(socket, { t: 'nack', seq, code: e.code })
            if (e.code === 'SESSION_EXPIRED') {
              const r = await expireNow(sessionId)
              if (r) await ended(sessionId, r.status)
              else {
                poisoned = true
                socket.close(RETRY_CLOSE, 'retry')
              }
            }
            if (e.code === 'SESSION_TERMINATED') socket.close(4410, 'ended')
          }
        } finally {
          wsAckLatency.observe((performance.now() - started) / 1000)
        }
      }

      socket.on('message', (data) => {
        let parsed: unknown
        try {
          parsed = JSON.parse(String(data))
        } catch {
          return fail('VALIDATION_FAILED', 'Malformed JSON')
        }
        let wasHello = false
        chain = chain
          .then(() => {
            wasHello = (parsed as { t?: string }).t === 'hello' && !sessionId
            return wasHello ? onHello(parsed) : onMessage(parsed)
          })
          .catch((err) => {
            req.log.error({ err }, 'ws handler error')
            // D-24: a hello that failed unexpectedly (also after sessionId was bound, e.g. the `term` branch's finalize):
            // close retryable now instead of leaving a welcome-less socket or waiting for the hello timeout (4002).
            if (wasHello && socket.readyState === socket.OPEN) {
              clearTimeout(helloTimer)
              fail('INTERNAL', 'Temporary error, retry', RETRY_CLOSE)
            }
          })
          .then(() => undefined)
      })
      socket.on('close', () => {
        clearTimeout(helloTimer)
        wsConnections.dec({ channel: 'exam' })
        if (!sessionId) return
        for (const c of examSockets.get(sessionId) ?? []) if (c.ws === socket) removeFrom(examSockets, sessionId, c)
        void ctx.redis
          .get(K.socket(sessionId))
          .then(async (v) => {
            if (v === token) await ctx.redis.del(K.socket(sessionId!))
          })
          .catch(() => undefined)
      })
    },
  )

  // Console channel `console:exam:{id}` (F-LC-*).
  const consoleHello = z.object({ t: z.literal('hello'), token: z.string(), examId: z.uuid() })
  app.get('/ws/console', { websocket: true, schema: { hide: true } }, (socket, req) => {
    if (!originOk(req.headers.origin)) return socket.close(4003, 'origin')
    wsConnections.inc({ channel: 'console' })
    let examId: string | null = null
    const ping = setInterval(() => socket.readyState === socket.OPEN && socket.ping(), 25_000)
    const timer = setTimeout(() => !examId && socket.close(4002, 'hello timeout'), 10_000)
    socket.on('message', async (data) => {
      if (examId) return
      try {
        const h = consoleHello.parse(JSON.parse(String(data)))
        const claims = await ctx.jwt.verify<AccessClaims>(h.token, 'access')
        const actor = claims ? await loadActor(ctx, claims.sub) : null
        if (!actor || !authorize(actor, 'live.view')) return socket.close(4403, 'forbidden')
        examId = h.examId
        clearTimeout(timer)
        addTo(consoleSockets, examId, socket)
        socket.send(JSON.stringify({ t: 'welcome', serverTime: new Date().toISOString() }))
      } catch {
        socket.close(4400, 'bad hello')
      }
    })
    socket.on('close', () => {
      clearInterval(ping)
      clearTimeout(timer)
      wsConnections.dec({ channel: 'console' })
      if (examId) removeFrom(consoleSockets, examId, socket)
    })
  })
}
export default routes

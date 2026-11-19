import fp from 'fastify-plugin'
import { hasZodFastifySchemaValidationErrors, isResponseSerializationError } from 'fastify-type-provider-zod'
import { ZodError } from 'zod'
import { AppError } from '../lib/errors'

/** Error envelope (§10.1): `{ error: { code, message, details? }, requestId, serverTime }`. */
export default fp(async (app) => {
  app.setErrorHandler((err, req, reply) => {
    const send = (status: number, code: string, message: string, details?: unknown) =>
      reply.status(status).send({
        error: { code, message, ...(details !== undefined ? { details } : {}) },
        requestId: req.id,
        serverTime: new Date().toISOString(),
      })

    if (err instanceof AppError) {
      if (err.status === 503) reply.header('retry-after', '1') // load shedding is retryable
      return send(err.status, err.code, err.message, err.details)
    }
    if (hasZodFastifySchemaValidationErrors(err))
      return send(
        400,
        'VALIDATION_FAILED',
        'Request validation failed',
        err.validation.map((v) => ({ path: v.instancePath, message: v.message })),
      )
    if (err instanceof ZodError) return send(400, 'VALIDATION_FAILED', 'Request validation failed', err.issues)
    if (isResponseSerializationError(err)) {
      req.log.error({ err }, 'response failed its schema')
      return send(500, 'INTERNAL', 'Internal error')
    }
    const e = err as { statusCode?: number; code?: string; message?: string }
    // @fastify/under-pressure shed the request (event loop / heap): retryable, and the candidate client retries 5xx.
    if (e.statusCode === 503 || e.code === 'FST_UNDER_PRESSURE') {
      reply.header('retry-after', '1')
      return send(503, 'RATE_LIMITED', 'Server is busy, retry shortly')
    }
    if (e.statusCode === 429) return send(429, 'RATE_LIMITED', 'Too many requests, slow down')
    if (e.statusCode === 404) return send(404, 'NOT_FOUND', 'Not found')
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500)
      return send(e.statusCode, 'VALIDATION_FAILED', e.message ?? 'Bad request')
    req.log.error({ err }, 'unhandled error')
    return send(500, 'INTERNAL', 'Internal error')
  })
  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send({
      error: { code: 'NOT_FOUND', message: `Route ${req.method} ${req.url} not found` },
      requestId: req.id,
      serverTime: new Date().toISOString(),
    }),
  )
})

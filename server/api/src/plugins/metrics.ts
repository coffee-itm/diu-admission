import fp from 'fastify-plugin'
import client from 'prom-client'
import { registry } from '../core/metrics'

export { registry }
client.collectDefaultMetrics({ register: registry })
export const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP latency',
  labelNames: ['method', 'route', 'status'],
  buckets: [0.01, 0.025, 0.05, 0.1, 0.15, 0.3, 0.5, 1, 2, 5],
  registers: [registry],
})
export const wsConnections = new client.Gauge({
  name: 'ws_connections',
  help: 'Open WebSocket connections',
  labelNames: ['channel'],
  registers: [registry],
})
export const wsAckLatency = new client.Histogram({
  name: 'ws_ack_seconds',
  help: 'Exam message processing latency',
  buckets: [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.3, 0.5, 1],
  registers: [registry],
})

export default fp(async (app) => {
  app.addHook('onResponse', async (req, reply) => {
    httpDuration.observe(
      { method: req.method, route: req.routeOptions.url ?? 'unknown', status: String(reply.statusCode) },
      reply.elapsedTime / 1000,
    )
  })
  // Internal only: Caddy never routes /v1/metrics publicly (§13.8).
  app.get('/v1/metrics', { schema: { hide: true }, config: { rateLimit: false } }, async (req, reply) => {
    const ip = req.ip
    const internal =
      /^(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|::1|::ffff:127\.|::ffff:10\.|::ffff:172\.|::ffff:192\.168\.)/.test(
        ip,
      )
    if (!internal) return reply.status(404).send()
    reply.header('content-type', registry.contentType)
    return registry.metrics()
  })
})

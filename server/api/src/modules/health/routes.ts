import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { sql } from '@diu/db'
import { ok } from '../../lib/http'

const routes: FastifyPluginAsyncZod = async (app) => {
  app.get('/health', { config: { rateLimit: false } }, async () => ok({ status: 'ok' }))
  app.get('/ready', { config: { rateLimit: false } }, async (_req, reply) => {
    const checks: Record<string, boolean> = {}
    await Promise.all([
      app.ctx.db
        .execute(sql`select 1`)
        .then(() => (checks.database = true))
        .catch(() => (checks.database = false)),
      app.ctx.redis
        .ping()
        .then((r) => (checks.valkey = r === 'PONG'))
        .catch(() => (checks.valkey = false)),
    ])
    const ready = Object.values(checks).every(Boolean)
    return reply.status(ready ? 200 : 503).send(ok({ ready, checks }))
  })
}
export default routes

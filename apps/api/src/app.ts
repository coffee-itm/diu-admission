import Fastify, { type FastifyServerOptions } from 'fastify'
import cookie from '@fastify/cookie'
import cors from '@fastify/cors'
import helmet from '@fastify/helmet'
import rateLimit from '@fastify/rate-limit'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import underPressure from '@fastify/under-pressure'
import websocket from '@fastify/websocket'
import {
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod'
import { v7 as uuidv7 } from 'uuid'
import pkg from '../package.json' with { type: 'json' }
import type { Ctx } from './core/context'
import authPlugin from './plugins/auth'
import errorsPlugin from './plugins/errors'
import idempotencyPlugin from './plugins/idempotency'
import metricsPlugin from './plugins/metrics'
import healthRoutes from './modules/health/routes'
import authRoutes from './modules/auth/routes'
import usersRoutes from './modules/users/routes'
import orgRoutes from './modules/org/routes'
import questionRoutes from './modules/questions/routes'
import examRoutes from './modules/exams/routes'
import candidateRoutes from './modules/candidate/routes'
import sessionRoutes from './modules/sessions/routes'
import wsRoutes from './modules/sessions/ws'
import liveRoutes from './modules/live/routes'
import integrityRoutes from './modules/integrity/routes'
import resultRoutes from './modules/results/routes'
import analyticsRoutes from './modules/analytics/routes'
import systemRoutes from './modules/system/routes'
import aiRoutes from './modules/ai/routes'
import { startFanout } from './modules/sessions/fanout'

// OpenAPI tag per module: the first path segment under /v1 (anything not listed keeps its own segment).
const TAGS: Record<string, string> = {
  health: 'health',
  ready: 'health',
  auth: 'auth',
  me: 'users',
  users: 'users',
  invitations: 'users',
  org: 'org',
  faculties: 'org',
  departments: 'org',
  programs: 'org',
  questions: 'questions',
  'review-queue': 'questions',
  exams: 'exams',
  candidate: 'candidate',
  sessions: 'sessions',
  live: 'live',
  integrity: 'integrity',
  results: 'results',
  analytics: 'analytics',
  ai: 'ai',
  system: 'system',
  audit: 'system',
  settings: 'system',
}
const tagged: typeof jsonSchemaTransform = (opts) => {
  const r = jsonSchemaTransform(opts)
  const seg = /^\/v1\/([^/]+)/.exec(r.url)?.[1]
  const schema = r.schema as { tags?: string[] } | undefined
  return seg && !schema?.tags ? { ...r, schema: { ...schema, tags: [TAGS[seg] ?? seg] } as typeof r.schema } : r
}

export async function buildApp(
  ctx: Ctx,
  opts: { logger?: FastifyServerOptions['logger'] | false; specOnly?: boolean } = {},
) {
  const app = Fastify({
    loggerInstance: opts.logger === false ? undefined : ctx.log,
    logger: opts.logger === false ? false : undefined,
    trustProxy: ctx.config.TRUST_PROXY,
    genReqId: () => uuidv7(),
    requestIdHeader: 'x-request-id',
    bodyLimit: 6 * 1024 * 1024,
    disableRequestLogging: ctx.config.isTest,
  } as FastifyServerOptions).withTypeProvider<ZodTypeProvider>()

  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.decorate('ctx', ctx)
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id)
  })

  await app.register(errorsPlugin)
  await app.register(helmet, {
    // JSON API: nothing may render it (§13.1). HTML CSPs are set per origin in Caddy.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: ctx.config.isProd ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
  })
  await app.register(cors, {
    origin: [ctx.config.APP_ORIGIN_CANDIDATE, ctx.config.APP_ORIGIN_CONSOLE],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    allowedHeaders: [
      'authorization',
      'content-type',
      'x-client',
      'idempotency-key',
      'x-request-id',
      'x-safeexambrowser-configkeyhash',
    ],
    exposedHeaders: ['idempotency-replayed', 'x-request-id'],
  })
  await app.register(cookie, { secret: ctx.config.COOKIE_SECRET })
  const mult = ctx.config.isProd ? 1 : ctx.config.RATE_LIMIT_MULTIPLIER
  if (mult > 1)
    app.addHook('onRoute', (route) => {
      const rl = (route.config as { rateLimit?: { max?: number } } | undefined)?.rateLimit
      if (rl && typeof rl.max === 'number') rl.max *= mult
    })
  await app.register(rateLimit, {
    global: true,
    max: 600 * mult,
    timeWindow: '1 minute',
    redis: ctx.redis,
    nameSpace: 'diu:rl:',
    skipOnError: true,
    keyGenerator: (req) => req.ip,
  })
  await app.register(underPressure, { maxEventLoopDelay: 1000, exposeStatusRoute: false })
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } })
  await app.register(metricsPlugin)
  await app.register(authPlugin)
  await app.register(idempotencyPlugin)

  // Before the /v1 routes so it sees them all (D-06a). The reference is generated from the same Zod schemas the routes validate with.
  await app.register(swagger, {
    openapi: {
      openapi: '3.1.0',
      info: { title: 'DIU Admission API', version: pkg.version },
      components: { securitySchemes: { bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' } } },
      security: [{ bearerAuth: [] }],
      tags: [...new Set(Object.values(TAGS))].map((name) => ({ name })),
    },
    transform: tagged,
  })
  if (!ctx.config.isProd)
    // The browsable UI needs a looser CSP than the JSON API's `default-src 'none'`; staticCSP applies it to /v1/docs* only.
    await app.register(swaggerUi, {
      routePrefix: '/v1/docs',
      staticCSP: true,
      transformStaticCSP: (h) => h.replace('upgrade-insecure-requests;', '').trim(),
    })

  await app.register(
    async (v1) => {
      await v1.register(healthRoutes)
      await v1.register(authRoutes)
      await v1.register(usersRoutes)
      await v1.register(orgRoutes)
      await v1.register(questionRoutes)
      await v1.register(examRoutes)
      await v1.register(candidateRoutes)
      await v1.register(sessionRoutes)
      await v1.register(wsRoutes)
      await v1.register(liveRoutes)
      await v1.register(integrityRoutes)
      await v1.register(resultRoutes)
      await v1.register(analyticsRoutes)
      await v1.register(systemRoutes)
      await v1.register(aiRoutes)
    },
    { prefix: '/v1' },
  )

  if (opts.specOnly) return app // `cli openapi`: routes registered, no storage / Valkey subscriber
  if (!ctx.config.isProd)
    await ctx.storage.ensureBucket().catch((err) => ctx.log.warn({ err }, 'storage bucket check failed'))
  const stopFanout = await startFanout(app)
  app.addHook('onClose', async () => stopFanout())
  return app
}

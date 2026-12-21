import Fastify, { type FastifyServerOptions } from 'fastify'
import cookie from '@fastify/cookie'
import { isIP } from 'node:net'
import { AppError, forbidden } from './lib/errors'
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
import { allowedOrigins } from './config'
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
import { closeRenderPool } from './lib/renderPool'

const limiterUnavailable = (cause: unknown) =>
  Object.assign(new AppError('RATE_LIMITED', 'Rate limiting unavailable, retry shortly', undefined, 503), { cause })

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
// Routes that need no bearer token (D-18): they opt out of the global `bearerAuth` with `security: []`.
const PUBLIC_ROUTES = new Set([
  'GET /v1/health',
  'GET /v1/ready',
  'POST /v1/auth/register',
  'POST /v1/auth/verify-email',
  'POST /v1/auth/resend-otp',
  'POST /v1/auth/login',
  'POST /v1/auth/2fa/setup', // authenticated by the short-lived mfaToken in the body
  'POST /v1/auth/2fa/verify',
  'POST /v1/auth/forgot',
  'POST /v1/auth/reset',
  'GET /v1/programs/public',
  'GET /v1/invitations/{token}',
  'POST /v1/invitations/{token}/accept',
])
// These authenticate with the httpOnly refresh cookie (`rt_<client>`) instead of a bearer token. Either app's cookie
// satisfies them (OR); logout also succeeds without one (it only clears the cookie), so `{}` marks it optional there.
const REFRESH_COOKIES: Record<string, string[]>[] = [{ refreshCookieCandidate: [] }, { refreshCookieConsole: [] }]
const REFRESH_COOKIE_ROUTES: Record<string, Record<string, string[]>[]> = {
  'POST /v1/auth/refresh': REFRESH_COOKIES,
  'POST /v1/auth/logout': [...REFRESH_COOKIES, {}],
}
const tagged: typeof jsonSchemaTransform = (opts) => {
  const r = jsonSchemaTransform(opts)
  const seg = /^\/v1\/([^/]+)/.exec(r.url)?.[1]
  const key = `${String((opts as { route?: { method?: string | string[] } }).route?.method).toUpperCase()} ${r.url.replace(/:(\w+)/g, '{$1}')}`
  const extra: { tags?: string[]; security?: Record<string, string[]>[] } = {}
  if (seg && !(r.schema as { tags?: string[] } | undefined)?.tags) extra.tags = [TAGS[seg] ?? seg]
  if (PUBLIC_ROUTES.has(key)) extra.security = []
  else if (REFRESH_COOKIE_ROUTES[key]) extra.security = REFRESH_COOKIE_ROUTES[key]
  return Object.keys(extra).length ? { ...r, schema: { ...r.schema, ...extra } as typeof r.schema } : r
}

export async function buildApp(
  ctx: Ctx,
  opts: { logger?: FastifyServerOptions['logger'] | false; specOnly?: boolean } = {},
) {
  const app = Fastify({
    loggerInstance: opts.logger === false ? undefined : ctx.log,
    logger: opts.logger === false ? false : undefined,
    trustProxy: ctx.config.isProd
      ? (address: string, hop: number) => hop === 0 && address === '127.0.0.1'
      : ctx.config.TRUST_PROXY,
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
    reply.header('cache-control', 'private, no-store')
  })

  await app.register(errorsPlugin)
  const origins = allowedOrigins(ctx.config)
  app.addHook('onRequest', async (req) => {
    if (ctx.config.isProd) {
      // cloudflared is the sole ingress. Never use a caller-supplied forwarding chain.
      delete req.headers['x-forwarded-for']
      const ip = req.headers['cf-connecting-ip']
      if (ip !== undefined) {
        if (req.socket.remoteAddress !== '127.0.0.1' || typeof ip !== 'string' || !isIP(ip)) throw forbidden()
        req.headers['x-forwarded-for'] = ip
      }
    }
    if (req.method === 'POST' && ['/v1/auth/refresh', '/v1/auth/logout'].includes(req.routeOptions.url ?? '')) {
      const origin = req.headers.origin
      if (origin ? !origins.includes(origin) : ctx.config.isProd) throw forbidden()
    }
  })
  await app.register(helmet, {
    // JSON API: nothing may render it (§13.1). HTML CSPs are set per origin in Caddy.
    contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } },
    crossOriginResourcePolicy: { policy: 'same-site' },
    referrerPolicy: { policy: 'no-referrer' },
    hsts: ctx.config.isProd ? { maxAge: 63072000, includeSubDomains: true, preload: true } : false,
  })
  await app.register(cors, {
    origin: origins,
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
  // @fastify/rate-limit silently allows the request when its store fails and `skipOnError` is true. That is right for
  // public reads, but auth routes must fail closed. Their configs set `skipOnError: false`; this facade tags store
  // failures as a retryable 503 so the shared error envelope never leaks a driver message.
  const limiterRedis: {
    defineCommand?: (name: string, def: { numberOfKeys: number; lua: string }) => void
    rateLimit?: (...args: unknown[]) => void
  } = {
    defineCommand(name, def) {
      ;(ctx.redis as unknown as { defineCommand: (name: string, def: unknown) => void }).defineCommand(name, def)
      if (name !== 'rateLimit') return
      limiterRedis.rateLimit = (...args) => {
        const callback = args.pop() as (err: Error | null, result?: [number, number]) => void
        try {
          ;(ctx.redis as unknown as { rateLimit: (...args: unknown[]) => void }).rateLimit(
            ...args,
            (err: Error | null, result?: [number, number]) => callback(err ? limiterUnavailable(err) : null, result),
          )
        } catch (err) {
          throw limiterUnavailable(err)
        }
      }
    },
  }
  await app.register(rateLimit, {
    global: true,
    max: 600 * mult,
    timeWindow: '1 minute',
    redis: limiterRedis,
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
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
          // `rt_<client>` (auth/service.ts cookieName): either app's refresh cookie satisfies refresh/logout.
          refreshCookieCandidate: { type: 'apiKey', in: 'cookie', name: 'rt_candidate' },
          refreshCookieConsole: { type: 'apiKey', in: 'cookie', name: 'rt_console' },
        },
      },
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
  app.addHook('onClose', closeRenderPool)
  return app
}

import { Queue } from 'bullmq'
import { Redis } from 'ioredis'
import pino, { type Logger } from 'pino'
import { createDb, type Db } from '@diu/db'
import type { Config } from '../config'
import { Jwt } from '../lib/jwt'
import { configurePasswordHashing } from '../lib/password'
import { createStorage, type Storage } from './storage'

export const QUEUE_NAMES = { email: 'email', release: 'release', maintenance: 'maintenance' } as const

export interface Ctx {
  config: Config
  db: Db
  sql: ReturnType<typeof createDb>['sql']
  redis: Redis
  /** Dedicated connection for publishing (subscribers need their own). */
  pub: Redis
  queues: { email: Queue; release: Queue; maintenance: Queue }
  jwt: Jwt
  log: Logger
  storage: Storage
  close(): Promise<void>
}

export function redisFromUrl(url: string, opts: { maxRetriesPerRequest?: number | null } = {}) {
  return new Redis(url, {
    maxRetriesPerRequest: opts.maxRetriesPerRequest === undefined ? 3 : opts.maxRetriesPerRequest,
    enableAutoPipelining: true,
    lazyConnect: false,
  })
}

export function createLogger(config: Config, name: string) {
  return pino({
    name,
    level: config.LOG_LEVEL,
    // PII redaction (§13.5).
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers.cookie',
        '*.password',
        '*.code',
        '*.token',
        '*.accessToken',
        '*.email',
        '*.phone',
        '*.otp',
        '*.sessionKey',
      ],
      censor: '[redacted]',
    },
    ...(config.isProd || config.isTest
      ? {}
      : { transport: { target: 'pino-pretty', options: { colorize: true, singleLine: true } } }),
  })
}

export function createContext(config: Config, name = 'api'): Ctx {
  configurePasswordHashing(config.ARGON2_MEMORY_KIB)
  const { db, sql } = createDb(config.DATABASE_URL, { max: config.DB_POOL_MAX })
  const redis = redisFromUrl(config.VALKEY_URL)
  const pub = redisFromUrl(config.VALKEY_URL)
  const bullConn = { connection: redisFromUrl(config.VALKEY_URL, { maxRetriesPerRequest: null }), prefix: 'diu:bull' }
  const queues = {
    email: new Queue(QUEUE_NAMES.email, bullConn),
    release: new Queue(QUEUE_NAMES.release, bullConn),
    maintenance: new Queue(QUEUE_NAMES.maintenance, bullConn),
  }
  const log = createLogger(config, name)
  return {
    config,
    db,
    sql,
    redis,
    pub,
    queues,
    jwt: new Jwt(config.JWT_SECRET),
    log,
    storage: createStorage(config),
    async close() {
      await Promise.allSettled([queues.email.close(), queues.release.close(), queues.maintenance.close()])
      bullConn.connection.disconnect()
      redis.disconnect()
      pub.disconnect()
      await sql.end({ timeout: 5 })
    },
  }
}

/** A Ctx that never connects (`cli openapi`: routes are registered, nothing is served). Queues / Valkey commands fail loudly if used. */
export function createOfflineContext(config: Config): Ctx {
  const { db, sql } = createDb(config.DATABASE_URL, { max: 1 })
  const redis = new Redis(config.VALKEY_URL, { lazyConnect: true })
  const unused = new Proxy(
    {},
    {
      get: (_t, k) => {
        throw new Error(`offline context: ${String(k)} is not available`)
      },
    },
  ) as Ctx['queues']
  return {
    config,
    db,
    sql,
    redis,
    pub: redis,
    queues: unused,
    jwt: new Jwt(config.JWT_SECRET),
    log: createLogger(config, 'offline'),
    storage: createStorage(config),
    async close() {
      redis.disconnect()
      await sql.end({ timeout: 1 })
    },
  }
}

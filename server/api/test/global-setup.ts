import postgres from 'postgres'
import { createDb } from '@diu/db'
import { runMigrations } from '@diu/db/migrate'
import { seedDevQuestions, seedOrg } from '@diu/db/seed'
import { Redis } from 'ioredis'
import { assertDisposable } from '../../../scripts/test-targets'

/**
 * Integration test infrastructure (§18.1): Postgres (pgvector) + Valkey.
 * The database is always disposable: Testcontainers by default, which needs no setup and no Supabase project.
 * Setting TEST_DATABASE_URL to reuse an existing *throwaway* stack is allowed but guarded (see `assertDisposable`).
 */
export default async function setup() {
  let dbUrl = process.env.TEST_DATABASE_URL
  let valkeyUrl = process.env.TEST_VALKEY_URL
  const stops: Array<() => Promise<unknown>> = []
  if (dbUrl || valkeyUrl || process.env.TEST_S3_ENDPOINT || process.env.TEST_S3_BUCKET) {
    dbUrl = assertDisposable(
      {
        DATABASE_URL: dbUrl,
        VALKEY_URL: valkeyUrl,
        S3_ENDPOINT: process.env.TEST_S3_ENDPOINT,
        S3_BUCKET: process.env.TEST_S3_BUCKET,
      },
      'test',
    )
  } else {
    const { GenericContainer, Wait } = await import('testcontainers')
    const pg = await new GenericContainer('pgvector/pgvector:pg17')
      .withEnvironment({ POSTGRES_PASSWORD: 'test', POSTGRES_DB: 'diu_test' })
      .withExposedPorts(5432)
      .withWaitStrategy(Wait.forLogMessage(/database system is ready to accept connections/, 2))
      .start()
    const vk = await new GenericContainer('valkey/valkey:8.1-alpine').withExposedPorts(6379).start()
    dbUrl = `postgres://postgres:test@${pg.getHost()}:${pg.getMappedPort(5432)}/diu_test`
    valkeyUrl = `redis://${vk.getHost()}:${vk.getMappedPort(6379)}/0`
    stops.push(
      () => pg.stop(),
      () => vk.stop(),
    )
    if (!process.env.TEST_S3_ENDPOINT) {
      const s3 = await new GenericContainer('versity/versitygw:v1.11.0')
        .withCommand(['--access', 'diu-dev-access', '--secret', 'diu-dev-secret-key-change-me', 'posix', '/tmp'])
        .withExposedPorts(7070)
        .start()
      process.env.TEST_S3_ENDPOINT = `http://${s3.getHost()}:${s3.getMappedPort(7070)}`
      stops.push(() => s3.stop())
    }
  }
  // Fresh schema every run — hence the guard.
  const admin = postgres(dbUrl, { max: 1, onnotice: () => {} })
  await admin.unsafe('drop schema if exists app cascade')
  await admin.end()
  await runMigrations(dbUrl)
  const { db, sql } = createDb(dbUrl, { max: 2 })
  await seedOrg(db)
  await seedDevQuestions(db, 30)
  await sql.end()
  const r = new Redis(valkeyUrl!)
  await r.flushdb()
  r.disconnect()

  process.env.TEST_DATABASE_URL = dbUrl
  process.env.TEST_VALKEY_URL = valkeyUrl
  // vitest globalSetup → workers: pass via provide-less env (forks inherit process.env).
  return async () => {
    for (const s of stops) await s()
  }
}

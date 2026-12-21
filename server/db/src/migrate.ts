import { drizzle } from 'drizzle-orm/postgres-js'
import { migrate } from 'drizzle-orm/postgres-js/migrator'
import postgres from 'postgres'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// Applies migrations to the primary and, when configured, the replica (§9 rule 1: schema changes don't replicate).
const migrationsFolder =
  process.env.MIGRATIONS_DIR ?? path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../migrations')

export async function runMigrations(url: string) {
  const sql = postgres(url, { max: 1, max_lifetime: null, onnotice: () => {} })
  try {
    // One session through Drizzle's journal read and transaction. Closing it releases the lock.
    const [lock] = await sql`select pg_try_advisory_lock(1145656641, 1) as acquired`
    if (!lock?.acquired) throw new Error('Another migration is in progress')
    await migrate(drizzle(sql), { migrationsFolder, migrationsSchema: 'app', migrationsTable: '__migrations' })
  } finally {
    await sql.end()
  }
}

// Bundled server/CLI entrypoints share import.meta.url; only the source script auto-runs.
if (process.argv[1]?.endsWith('/migrate.ts') && import.meta.url === `file://${process.argv[1]}`) {
  const targets = [
    process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL,
    process.env.REPLICA_DATABASE_URL,
  ].filter(Boolean) as string[]
  if (targets.length === 0) {
    console.error('DATABASE_DIRECT_URL or DATABASE_URL is required')
    process.exit(1)
  }
  for (const url of targets) {
    const host = new URL(url).host
    console.log(`migrating ${host} …`)
    await runMigrations(url)
    console.log(`migrated ${host}`)
  }
}

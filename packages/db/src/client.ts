import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js'
import postgres from 'postgres'
import * as schema from './schema'

export type Db = PostgresJsDatabase<typeof schema>
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]
export type DbOrTx = Db | Tx

/**
 * postgres.js client. `prepare: false` is required for Supavisor transaction mode (§6.2).
 */
export function createDb(url: string, opts: { max?: number; prepare?: boolean } = {}) {
  const sql = postgres(url, {
    max: opts.max ?? 10,
    prepare: opts.prepare ?? false,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
    connection: { search_path: 'app,public,extensions' },
  })
  const db = drizzle(sql, { schema, casing: 'snake_case' })
  return { db, sql }
}

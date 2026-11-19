import postgres from 'postgres'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

// Applies sql/grants.sql (RLS + grants + publication) as the migration owner. Dev databases without the
// Supabase roles are skipped gracefully.
const url = process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_DIRECT_URL is required')
const sql = postgres(url, { max: 1, onnotice: () => {} })
const [{ exists } = { exists: false }] = await sql<
  { exists: boolean }[]
>`select exists(select 1 from pg_roles where rolname = 'app_rw') as exists`
if (!exists) {
  console.log('app_rw role not found — run sql/supabase-hardening.sql first (skipping; fine for local dev).')
} else {
  const file = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../sql/grants.sql')
  await sql.unsafe(readFileSync(file, 'utf8'))
  console.log('grants + RLS applied')
}
await sql.end()

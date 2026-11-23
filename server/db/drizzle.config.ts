import { defineConfig } from 'drizzle-kit'

const url = process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_DIRECT_URL (or DATABASE_URL) is required — Supabase is the only database')

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/schema.ts',
  out: './migrations',
  schemaFilter: ['app'],
  dbCredentials: { url },
  strict: true,
})

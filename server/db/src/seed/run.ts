import { createDb } from '../client'
import { seedDevQuestions, seedOrg } from './index'

const url = process.env.DATABASE_DIRECT_URL ?? process.env.DATABASE_URL
if (!url) throw new Error('DATABASE_URL is required')
const { db, sql } = createDb(url, { max: 1 })
await seedOrg(db)
console.log('org + sections seeded')
if (process.env.NODE_ENV !== 'production' && !process.argv.includes('--org-only')) {
  const r = await seedDevQuestions(db)
  console.log(`dev question bank: ${r.inserted} inserted`)
}
await sql.end()

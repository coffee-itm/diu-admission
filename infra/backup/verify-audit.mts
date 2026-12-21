import { verifyAuditChain } from '../../server/api/src/core/audit'
import { createDb } from '../../server/db/src/client'

const url = process.env.VERIFY_DATABASE_URL
if (!url) throw new Error('Missing scratch database URL')
const { db, sql } = createDb(url, { max: 1 })
try {
  const chain = await verifyAuditChain(db)
  if (!chain.ok || String(chain.checked) !== process.argv[2]) {
    throw new Error(`Audit chain failed: checked ${chain.checked}, broken at ${chain.brokenAt}`)
  }
  const invalid = await sql`
    select 1 from app.audit_anchors a left join app.audit_logs l on l.id = a.last_audit_id
    where l.id is null or l.hash is distinct from a.hash limit 1`
  if (invalid.length) throw new Error('Audit anchor mismatch')
  console.log(`Audit chain and database anchors verified: ${chain.checked} rows`)
} finally {
  await sql.end()
}

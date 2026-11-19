import { auditAnchors, auditLogs, desc, eq, type DbOrTx } from '@diu/db'
import type { Ctx } from './context'
import { verifyAuditChain } from './audit'

/**
 * Audit anchoring (§13.6, R-051): the latest chain hash is written to `audit_anchors` AND copied to object storage
 * (write-once bucket in production). A DB admin who rewrites history can recompute the chain, but not the anchors
 * already copied off the database.
 */
export async function anchorAudit(ctx: Ctx) {
  const [last] = await ctx.db
    .select({ id: auditLogs.id, hash: auditLogs.hash })
    .from(auditLogs)
    .orderBy(desc(auditLogs.id))
    .limit(1)
  if (!last) return null
  const [prev] = await ctx.db.select().from(auditAnchors).orderBy(desc(auditAnchors.anchoredAt)).limit(1)
  if (prev && prev.lastAuditId === last.id) return prev
  const [a] = await ctx.db.insert(auditAnchors).values({ lastAuditId: last.id, hash: last.hash }).returning()
  if (ctx.storage.enabled) {
    await ctx.storage.put(
      `audit-anchors/${a!.anchoredAt.toISOString()}-${a!.lastAuditId}.json`,
      JSON.stringify({ lastAuditId: a!.lastAuditId, hash: a!.hash, anchoredAt: a!.anchoredAt }),
      'application/json',
    )
  }
  return a
}

/** Full verification: chain integrity + every anchor still matches the chain (and its off-database copy). */
export async function verifyAuditWithAnchors(ctx: Ctx, db: DbOrTx = ctx.db) {
  const chain = await verifyAuditChain(db)
  const anchors = await db.select().from(auditAnchors).orderBy(auditAnchors.anchoredAt)
  const mismatches: Array<{ anchorId: string; lastAuditId: number; reason: string }> = []
  for (const a of anchors) {
    const [row] = await db.select({ hash: auditLogs.hash }).from(auditLogs).where(eq(auditLogs.id, a.lastAuditId))
    if (!row) mismatches.push({ anchorId: a.id, lastAuditId: a.lastAuditId, reason: 'anchored row missing' })
    else if (row.hash !== a.hash)
      mismatches.push({ anchorId: a.id, lastAuditId: a.lastAuditId, reason: 'hash differs from anchor' })
    if (ctx.storage.enabled) {
      const copy = await ctx.storage.get(`audit-anchors/${a.anchoredAt.toISOString()}-${a.lastAuditId}.json`)
      if (!copy) mismatches.push({ anchorId: a.id, lastAuditId: a.lastAuditId, reason: 'off-database copy missing' })
      else if ((JSON.parse(copy.toString()) as { hash: string }).hash !== a.hash)
        mismatches.push({
          anchorId: a.id,
          lastAuditId: a.lastAuditId,
          reason: 'anchor row altered (differs from stored copy)',
        })
    }
  }
  return { ...chain, anchors: anchors.length, ok: chain.ok && mismatches.length === 0, mismatches }
}

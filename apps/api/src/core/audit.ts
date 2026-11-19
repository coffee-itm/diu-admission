import { auditLogs, desc, sql, type DbOrTx } from '@diu/db'
import { canonicalJson } from '@diu/domain'
import { createHash } from 'node:crypto'

export const GENESIS_HASH = '0'.repeat(64)

export interface AuditEntry {
  actorId: string | null
  action: string
  entity: string
  entityId?: string | null
  diff?: Record<string, unknown>
  ip?: string | null
}

export function auditHash(prevHash: string, row: Omit<AuditEntry, 'ip'> & { at: Date; ip?: string | null }) {
  return createHash('sha256')
    .update(
      prevHash +
        canonicalJson({
          actorId: row.actorId,
          action: row.action,
          entity: row.entity,
          entityId: row.entityId ?? null,
          diff: row.diff ?? {},
          ip: row.ip ?? null,
          at: row.at,
        }),
    )
    .digest('hex')
}

/**
 * Appends a hash-chained audit row (§13.6): hash = SHA256(prev_hash ‖ canonical_json(row)).
 * A transaction-scoped advisory lock serializes writers so the chain never forks.
 */
export async function writeAudit(db: DbOrTx, e: AuditEntry) {
  const run = async (tx: DbOrTx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(7461001)`)
    const [last] = await tx.select({ hash: auditLogs.hash }).from(auditLogs).orderBy(desc(auditLogs.id)).limit(1)
    const prevHash = last?.hash ?? GENESIS_HASH
    const at = new Date(Math.floor(Date.now() / 1000) * 1000)
    const hash = auditHash(prevHash, { ...e, at })
    await tx.insert(auditLogs).values({
      actorId: e.actorId,
      action: e.action,
      entity: e.entity,
      entityId: e.entityId ?? null,
      diff: e.diff ?? {},
      ip: e.ip ?? null,
      at,
      prevHash,
      hash,
    })
  }
  // Always inside a transaction (advisory xact lock needs one).
  if ('rollback' in db) return run(db)
  return (db as Extract<DbOrTx, { transaction: unknown }>).transaction(run)
}

/** Recomputes the chain; returns the first broken row id or null. */
export async function verifyAuditChain(db: DbOrTx): Promise<{ ok: boolean; checked: number; brokenAt: number | null }> {
  const rows = await db.select().from(auditLogs).orderBy(auditLogs.id)
  let prev = GENESIS_HASH
  for (const r of rows) {
    const h = auditHash(prev, {
      actorId: r.actorId,
      action: r.action,
      entity: r.entity,
      entityId: r.entityId,
      diff: r.diff as Record<string, unknown>,
      ip: r.ip,
      at: r.at,
    })
    if (r.prevHash !== prev || r.hash !== h) return { ok: false, checked: rows.length, brokenAt: r.id }
    prev = r.hash
  }
  return { ok: true, checked: rows.length, brokenAt: null }
}

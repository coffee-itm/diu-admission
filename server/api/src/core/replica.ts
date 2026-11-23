import postgres from 'postgres'
import type { Ctx } from './context'

const SLOT = 'diu_replica'

/**
 * §9 layer 2 — replica health (worker, every minute): replication lag, retained WAL, schema parity. If the replica
 * has been down for > 6 h the slot is dropped so it can't fill the primary's disk; the replica is then re-seeded.
 */
export async function replicaHealth(ctx: Ctx) {
  const url = process.env.REPLICA_DATABASE_URL
  if (!url) return null
  const replica = postgres(url, { max: 1, onnotice: () => {}, connect_timeout: 5 })
  const health: Record<string, unknown> = { configured: true, checkedAt: new Date().toISOString() }
  try {
    const [slot] = await ctx.sql<{ active: boolean; retained_bytes: string | null }[]>`
      select active, pg_wal_lsn_diff(pg_current_wal_lsn(), restart_lsn)::text as retained_bytes from pg_replication_slots where slot_name = ${SLOT}`
    health.slot = slot
      ? { active: slot.active, retainedMb: Math.round(Number(slot.retained_bytes ?? 0) / 1048576) }
      : null
    try {
      const [sub] = await replica<
        { lag_sec: number | null }[]
      >`select extract(epoch from now() - latest_end_time)::float as lag_sec from pg_stat_subscription where subname = 'diu_sub' limit 1`
      health.lagSec = sub?.lag_sec ?? null
      health.replicaUp = true
    } catch (e) {
      health.replicaUp = false
      health.error = (e as Error).message
    }
    // Schema parity: column sets in `app` must match (migrations apply to both).
    const cols = (rows: Array<{ t: string; c: string; d: string }>) => new Set(rows.map((r) => `${r.t}.${r.c}:${r.d}`))
    const q = `select table_name as t, column_name as c, data_type as d from information_schema.columns where table_schema = 'app'`
    if (health.replicaUp) {
      const a = cols(await ctx.sql.unsafe(q))
      const b = cols(await replica.unsafe(q))
      const missing = [...a].filter((x) => !b.has(x))
      const extra = [...b].filter((x) => !a.has(x))
      health.schemaParity = missing.length === 0 && extra.length === 0
      if (!health.schemaParity)
        health.schemaDiff = { missingOnReplica: missing.slice(0, 20), extraOnReplica: extra.slice(0, 20) }
    }
    // Protect the primary's disk.
    const downKey = 'diu:replica:down_since'
    if (slot && !slot.active) {
      const since = Number((await ctx.redis.get(downKey)) ?? 0) || Date.now()
      await ctx.redis.set(downKey, String(since), 'NX')
      if (Date.now() - since > 6 * 3600_000) {
        await ctx.sql`select pg_drop_replication_slot(${SLOT})`
        health.slotDropped = true
        ctx.log.error('replica down > 6 h — replication slot dropped; re-seed the replica (docs/runbooks/failover.md)')
        await ctx.redis.del(downKey)
      }
    } else await ctx.redis.del(downKey)
    health.ok =
      !!health.replicaUp &&
      (health.lagSec === null || (health.lagSec as number) < 60) &&
      health.schemaParity !== false &&
      ((health.slot as { retainedMb?: number } | null)?.retainedMb ?? 0) < 100
  } finally {
    await replica.end({ timeout: 2 })
  }
  await ctx.redis.set('diu:replica:health', JSON.stringify(health), 'EX', 300)
  return health
}

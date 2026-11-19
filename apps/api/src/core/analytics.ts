import type { Ctx } from './context'

const SEQ_KEY = 'diu:analytics:seq'
const AT_KEY = 'diu:analytics:at'

/**
 * §8.5 — refresh the analytics materialized views (worker, every minute). Statement triggers on registrations,
 * sessions, results and users bump `app.analytics_change_seq`; if it hasn't moved since the last refresh we skip.
 * The counter is read *before* refreshing, so a write that lands mid-refresh still triggers the next run.
 */
export async function refreshAnalytics(ctx: Ctx, opts: { force?: boolean } = {}) {
  const [row] = await ctx.sql<
    { v: string; called: boolean }[]
  >`select last_value::text as v, is_called as called from app.analytics_change_seq`
  const seq = row?.called ? row.v : '0'
  if (!opts.force && (await ctx.redis.get(SEQ_KEY)) === seq) return null
  // One refresh at a time even if a job overlaps a manual CLI call. Lock + unlock on one reserved connection.
  const conn = await ctx.sql.reserve()
  try {
    const [lock] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(hashtext('diu:refresh_analytics')) as ok`
    if (!lock?.ok) return null
    try {
      const t = performance.now()
      await conn`select app.refresh_analytics()`
      const ms = Math.round(performance.now() - t)
      await ctx.redis.mset(SEQ_KEY, seq, AT_KEY, new Date().toISOString())
      return { ms, seq }
    } finally {
      await conn`select pg_advisory_unlock(hashtext('diu:refresh_analytics'))`
    }
  } finally {
    conn.release()
  }
}

/** When the views were last refreshed (ISO), for the "as of" label in the console. */
export async function analyticsAsOf(ctx: Ctx) {
  return ctx.redis.get(AT_KEY)
}

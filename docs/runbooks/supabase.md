# Supabase setup (R-005)

1. Create the project (Postgres 17). Free tier is for dev/staging only; **Pro for live exams** (§8.6).
2. Settings → API → **Exposed schemas: remove all** (or disable the Data API). The app schema is `app`, never `public`.
3. Database → Extensions: enable `citext` and `vector` (they live in `extensions`).
4. Run the hardening script once as `postgres` on the **direct** connection:
   ```bash
   psql "$DATABASE_DIRECT_URL" -v app_owner_pw=… -v app_rw_pw=… -v ai_reader_pw=… -v replicator_pw=… \
        -f packages/db/sql/supabase-hardening.sql
   ```
5. Migrations run as `app_owner` on the direct/session connection: `DATABASE_DIRECT_URL=postgres://app_owner:…@db.<ref>.supabase.co:5432/postgres pnpm db:migrate`.
6. Apply grants + RLS deny-all + the replication publication (idempotent, re-run after every migration that adds tables):
   `DATABASE_DIRECT_URL=… pnpm --filter @diu/db harden`.
7. The API/worker use `app_rw` through **Supavisor transaction mode** (`…pooler.supabase.com:6543`, `prepare: false` is already set).
8. Pro only: Settings → Network restrictions → allow only the app host IP.

## Checklist

- [ ] Data API exposes no schema
- [ ] `anon`/`authenticated` have no grants on `app` (`\dp app.*` shows only `app_rw`, `app_owner`, `replicator`)
- [ ] RLS enabled on every `app` table (`select relname from pg_class where relnamespace='app'::regnamespace and relkind='r' and not relrowsecurity` → empty)
- [ ] `app_rw` cannot UPDATE/DELETE `session_events` / `audit_logs`
- [ ] `ai_reader` has `statement_timeout = 5s`

## Replication connectivity decision (§9 rule 5)

Supabase direct connections are IPv6 by default. If the app host has IPv6 → logical replication works as is.
If not: enable the **IPv4 add-on** (Pro) or fall back to **15-minute dumps** during exam windows
(`touch /backups/.exam-window` enables hourly; set the cron to `*/15` for the window). The live replica is task R-049 (P3).

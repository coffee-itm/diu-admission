# Supabase setup (R-005)

1. Create the project (Postgres 17). Free tier is for dev/staging only; **Pro for live exams** (§8.6).
2. Settings → API → **Exposed schemas: remove all** (or disable the Data API). The app schema is `app`, never `public`.
3. Database → Extensions: enable `citext` and `vector` (they live in `extensions`).
4. Run the hardening script once as `postgres` on the **direct** (or Supavisor session) connection:
   ```bash
   psql "$DIRECT_URL" -v app_owner_pw=... -v app_rw_pw=... -v ai_reader_pw=... -v replicator_pw=... \
        -f server/db/sql/supabase-hardening.sql
   ```
5. Migrations run as `app_owner`: `DATABASE_DIRECT_URL=postgres://app_owner.<ref>:...@<pooler-host>:5432/postgres pnpm db:migrate`.
6. Apply grants + RLS deny-all (idempotent, re-run after every migration that adds tables):
   `DATABASE_DIRECT_URL=... pnpm --filter @diu/db harden`.
   The logical-replication publication `diu_pub` is **not** created here — it needs superuser, so step 4 makes it.
7. The API/worker use `app_rw` through **Supavisor transaction mode** (`<pooler-host>:6543`, `prepare: false` is already set).
8. Pro only: Settings → Network restrictions → allow only the app host IP.

## Checklist

- [ ] Data API exposes no schema
- [ ] `anon`/`authenticated` have no grants on `app` (`\dp app.*` shows only `app_rw`, `app_owner`, `replicator`)
- [ ] RLS enabled on every `app` table (`select relname from pg_class where relnamespace='app'::regnamespace and relkind='r' and not relrowsecurity` → `__migrations` only, which Drizzle owns)
- [ ] `app_rw` cannot UPDATE/DELETE `session_events` / `audit_logs`
- [ ] `ai_reader` has `statement_timeout = 5s`
- [ ] `diu_pub` exists and covers every `app` table (`select count(*) from pg_publication_tables where pubname='diu_pub'`)

## Traps (found connecting the first real project, 2026-11-22, ref `pzxlbkpffpeqwvjiylvt`)

- **The direct host is IPv6-only.** `db.<ref>.supabase.co` resolves to an AAAA record and nothing else, so a host
  without IPv6 cannot reach it. Use the **Supavisor hostname** for everything: session mode `:5432` for
  migrations/`harden`/psql-as-postgres, transaction mode `:6543` for the API. A Supavisor username is
  `<role>.<project-ref>`, not `<role>`.
- **The pooler region is not derivable from the ref.** The wrong region answers
  `(ENOTFOUND) tenant/user postgres.<ref> not found`. Probe `aws-{0,1,2}-<region>.pooler.supabase.com:6543`
  across regions until one returns `postgres`. This project is `aws-1-ap-southeast-2`.
- **Supabase's `postgres` is not a superuser.** It has CREATEROLE/CREATEDB plus `supabase_privileged_role`.
  So: it can only `ALTER SCHEMA app OWNER TO app_owner` after `GRANT app_owner, ... TO postgres`, and
  `CREATE PUBLICATION ... FOR TABLES IN SCHEMA` — which no other role may run — has to happen in the hardening
  script, not in `grants.sql`. Both are in the script now.
- **`app_owner` needs `GRANT CREATE, CONNECT ON DATABASE postgres`**, because Drizzle's migrator issues
  `CREATE SCHEMA IF NOT EXISTS app` before anything else.

## Replication connectivity decision (§9 rule 5)

Supabase direct connections are IPv6 by default. If the app host has IPv6 → logical replication works as is.
If not: enable the **IPv4 add-on** (Pro) or fall back to **15-minute dumps** during exam windows
(`touch /backups/.exam-window` enables hourly; set the cron to `*/15` for the window). The live replica is task R-049 (P3).

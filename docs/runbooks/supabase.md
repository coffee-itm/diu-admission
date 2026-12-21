# Supabase setup (R-005)

1. Create the project (Postgres 17). Free tier is for dev/staging only; **Pro for live exams** (§8.6).
2. Settings → API → **Exposed schemas: remove all** (or disable the Data API). The app schema is `app`, never `public`.
3. Database → Extensions: enable `citext` and `vector` (they live in `extensions`).
4. For a **new project only**, use a protected operator shell as `postgres` on the **direct** or Supavisor session connection.
   Supply libpq `PGHOST`, `PGPORT=5432`, `PGDATABASE=postgres`, `PGUSER`, `PGPASSFILE` (0600),
   `PGSSLMODE=verify-full` and `PGSSLROOTCERT`. Inject strong random `DIU_APP_OWNER_PASSWORD`,
   `DIU_APP_RW_PASSWORD`, `DIU_AI_READER_PASSWORD` and `DIU_REPLICATOR_PASSWORD` from a secret manager.
   This bootstrap sets passwords; never rerun it on a live primary to check settings.
   ```bash
   psql -X -v ON_ERROR_STOP=1 -f server/db/sql/supabase-hardening.sql
   ```
5. Close the bootstrap shell. Migrate as `app_owner` using the [verified release procedure](deploy.md).
6. Apply grants + RLS deny-all (idempotent, re-run after every migration that adds tables):
   `DATABASE_DIRECT_URL=... pnpm --filter @diu/db harden`.
   The logical-replication publication `diu_pub` is **not** created here — it needs superuser, so step 4 makes it.
7. The API/worker use `app_rw` through **Supavisor transaction mode** (`<pooler-host>:6543`, `prepare: false` is already set).
8. Pro only: Settings → Network restrictions → allow only the app host IP.

## Read-only runtime check

After migrations and grants, use a fresh shell with the runtime pooler host, `PGPORT=6543`,
`PGUSER=app_rw.<project-ref>`, `PGDATABASE=postgres`, matching protected `PGPASSFILE`, `PGSSLMODE=verify-full`
and `PGSSLROOTCERT`. Run `psql -X -f deploy/native/supabase-preflight.sql` on the VPS. It checks role privileges,
extensions, RLS, schema access and append-only grants in a read-only transaction. Existing installations may
still grant database CREATE to `app_rw`; have the database owner review and revoke it before activation.
Set `NODE_EXTRA_CA_CERTS` in the process environment **before** launching Node (systemd `EnvironmentFile=`
does this). Loading it through Node's `--env-file` alone failed certificate verification in the runtime rehearsal.
Install the Supabase CA at the configured path on the VPS. Never disable TLS verification.
Check the Data API, backups, network policy and actual pool limits separately in Supabase.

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

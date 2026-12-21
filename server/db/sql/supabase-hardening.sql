-- Supabase hardening (§8.3, task R-005). Run ONCE as the `postgres` user (Supabase SQL editor or psql on the
-- direct connection) BEFORE the first migration. Use psql 17 with protected environment variables.
--
--   psql -X -v ON_ERROR_STOP=1 -f server/db/sql/supabase-hardening.sql
--
-- After this script: run migrations as app_owner (DATABASE_DIRECT_URL), then run grants.sql as app_owner.

\getenv app_owner_pw DIU_APP_OWNER_PASSWORD
\getenv app_rw_pw DIU_APP_RW_PASSWORD
\getenv ai_reader_pw DIU_AI_READER_PASSWORD
\getenv replicator_pw DIU_REPLICATOR_PASSWORD
BEGIN;
CREATE SCHEMA IF NOT EXISTS app;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') THEN CREATE ROLE app_owner LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN CREATE ROLE app_rw LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ai_reader') THEN CREATE ROLE ai_reader LOGIN; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'replicator') THEN CREATE ROLE replicator LOGIN REPLICATION; END IF;
END $$;

ALTER ROLE app_owner PASSWORD :'app_owner_pw';
ALTER ROLE app_rw PASSWORD :'app_rw_pw';
ALTER ROLE ai_reader PASSWORD :'ai_reader_pw';
ALTER ROLE replicator PASSWORD :'replicator_pw';

-- Supabase's `postgres` is NOT a superuser (it is `postgres` with CREATEROLE/CREATEDB + the new roles granted),
-- so it can only ALTER SCHEMA ... OWNER TO a role it is a member of. Without this the next statement fails with
-- "must be able to SET ROLE app_owner".
GRANT app_owner, app_rw, ai_reader, replicator TO postgres;

-- Migrations run as app_owner and Drizzle issues `CREATE SCHEMA IF NOT EXISTS app` first, so app_owner needs
-- CREATE on the database itself (the schema already exists here, but Drizzle does not know that).
GRANT CREATE, CONNECT ON DATABASE postgres TO app_owner;
GRANT CONNECT ON DATABASE postgres TO app_rw;
REVOKE CREATE ON DATABASE postgres FROM app_rw;

ALTER SCHEMA app OWNER TO app_owner;
GRANT USAGE ON SCHEMA app TO app_rw, ai_reader, replicator;
GRANT USAGE ON SCHEMA extensions TO app_owner, app_rw;
ALTER ROLE app_rw SET search_path = app, extensions;
ALTER ROLE app_owner SET search_path = app, extensions;
ALTER ROLE ai_reader SET search_path = app;
ALTER ROLE ai_reader SET statement_timeout = '5s';
ALTER ROLE app_rw SET statement_timeout = '30s';

-- The Data API (PostgREST) must never see `app`: in the Supabase dashboard → Settings → API, remove every schema
-- from "Exposed schemas" (or disable the Data API). Belt and braces:
REVOKE ALL ON SCHEMA app FROM anon, authenticated;

-- Logical replication publication (§9 layer 2). It must be created here, as `postgres`, and not in
-- sql/grants.sql: `CREATE PUBLICATION ... FOR TABLES IN SCHEMA` needs superuser or Supabase's
-- `supabase_privileged_role`, and app_owner (which runs the migrations and the grants) has neither.
-- `FOR TABLES IN SCHEMA` is dynamic, so tables added by later migrations join it automatically.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'diu_pub') THEN
    CREATE PUBLICATION diu_pub FOR TABLES IN SCHEMA app;
  END IF;
END $$;
COMMIT;

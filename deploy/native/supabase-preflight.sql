-- Run using the API's app_rw identity after migration and grants, through the runtime pool.
\set ON_ERROR_STOP on
BEGIN READ ONLY;
SET LOCAL statement_timeout = '10s';
DO $check$
BEGIN
  IF current_user <> 'app_rw' OR EXISTS (
    SELECT FROM pg_roles WHERE rolname = current_user AND (rolsuper OR rolbypassrls OR rolcreaterole OR rolcreatedb)
  ) OR pg_has_role(current_user, 'app_owner', 'MEMBER') OR has_database_privilege(current_database(), 'CREATE') THEN
    RAISE EXCEPTION 'Expected restricted app_rw role';
  END IF;
  IF current_setting('server_version_num')::int < 170000 OR
     (SELECT count(*) FROM pg_extension WHERE extname IN ('citext', 'vector')) <> 2 THEN
    RAISE EXCEPTION 'Require PostgreSQL 17+ with citext and vector';
  END IF;
  IF NOT has_schema_privilege('app', 'USAGE') OR has_schema_privilege('app', 'CREATE') OR
     has_schema_privilege('anon', 'app', 'USAGE') OR has_schema_privilege('authenticated', 'app', 'USAGE') THEN
    RAISE EXCEPTION 'Check app schema grants';
  END IF;
  IF EXISTS (
    SELECT FROM pg_class WHERE relnamespace = 'app'::regnamespace AND relkind IN ('r','p')
      AND relname <> '__migrations' AND (NOT relrowsecurity OR relowner = current_user::regrole)
  ) THEN
    RAISE EXCEPTION 'Runtime table ownership or missing RLS';
  END IF;
  IF EXISTS (
    SELECT FROM unnest(ARRAY['app.session_events','app.audit_logs','app.session_edit_receipts']) AS t(name)
    WHERE has_table_privilege(name, 'UPDATE,DELETE,TRUNCATE')
      OR NOT has_table_privilege(name, 'INSERT') OR NOT has_table_privilege(name, 'SELECT')
  ) THEN
    RAISE EXCEPTION 'Check append-only grants';
  END IF;
  IF NOT has_table_privilege('app.sessions', 'UPDATE') OR NOT has_table_privilege('app.session_answers', 'UPDATE') THEN
    RAISE EXCEPTION 'Missing autosave permissions';
  END IF;
END
$check$;
SELECT seq, digest FROM app.session_edit_receipts LIMIT 0;
ROLLBACK;
\echo 'Runtime database preflight passed'

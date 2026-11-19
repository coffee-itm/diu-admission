-- Grants + RLS deny-by-default (§8.3). Run as app_owner after every migration that adds tables (idempotent).
DO $$
DECLARE t record;
BEGIN
  FOR t IN SELECT tablename FROM pg_tables WHERE schemaname = 'app' AND tablename <> '__migrations' LOOP
    EXECUTE format('ALTER TABLE app.%I ENABLE ROW LEVEL SECURITY', t.tablename);
    EXECUTE format('DROP POLICY IF EXISTS app_rw_all ON app.%I', t.tablename);
    -- Only the backend role gets a policy; anon/authenticated have none → deny all.
    EXECUTE format('CREATE POLICY app_rw_all ON app.%I TO app_rw USING (true) WITH CHECK (true)', t.tablename);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON app.%I TO app_rw', t.tablename);
    EXECUTE format('REVOKE ALL ON app.%I FROM anon, authenticated', t.tablename);
  END LOOP;
END $$;

-- §8.5 materialized views: read-only for the app; refresh goes through app.refresh_analytics() (security definer).
DO $$
DECLARE m record;
BEGIN
  FOR m IN SELECT matviewname FROM pg_matviews WHERE schemaname = 'app' LOOP
    EXECUTE format('GRANT SELECT ON app.%I TO app_rw', m.matviewname);
    EXECUTE format('REVOKE ALL ON app.%I FROM anon, authenticated', m.matviewname);
  END LOOP;
END $$;
GRANT EXECUTE ON FUNCTION app.refresh_analytics() TO app_rw;

-- Append-only for the app role (the trigger blocks everyone else too).
REVOKE UPDATE, DELETE ON app.session_events, app.audit_logs FROM app_rw;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO app_rw;

-- Logical replication publication on durable tables (§9 layer 2).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'diu_pub') THEN
    CREATE PUBLICATION diu_pub FOR TABLES IN SCHEMA app;
  END IF;
END $$;
GRANT SELECT ON ALL TABLES IN SCHEMA app TO replicator;

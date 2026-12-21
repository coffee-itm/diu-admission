CREATE TABLE "app"."session_edit_receipts" (
	"session_id" uuid NOT NULL,
	"seq" integer NOT NULL,
	"digest" text NOT NULL,
	CONSTRAINT "session_edit_receipts_session_id_seq_pk" PRIMARY KEY("session_id","seq")
);
--> statement-breakpoint
ALTER TABLE "app"."session_edit_receipts" ADD CONSTRAINT "session_edit_receipts_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE app.session_edit_receipts ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'app_rw') THEN
    CREATE POLICY app_rw_all ON app.session_edit_receipts TO app_rw USING (true) WITH CHECK (true);
    GRANT SELECT, INSERT ON app.session_edit_receipts TO app_rw;
    REVOKE UPDATE, DELETE ON app.session_edit_receipts FROM app_rw;
  END IF;
END $$;

-- Integrity rules enforced in the database (§8.2).

-- Append-only tables: UPDATE/DELETE blocked for everyone unless the retention job sets app.allow_purge = 'on'
-- inside its own transaction.
CREATE OR REPLACE FUNCTION app.forbid_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF current_setting('app.allow_purge', true) = 'on' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '% on %.% is not allowed (append-only)', TG_OP, TG_TABLE_SCHEMA, TG_TABLE_NAME
    USING ERRCODE = 'insufficient_privilege';
END $$;
--> statement-breakpoint
CREATE TRIGGER session_events_append_only BEFORE UPDATE OR DELETE ON app.session_events
  FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation();
--> statement-breakpoint
CREATE TRIGGER audit_logs_append_only BEFORE UPDATE OR DELETE ON app.audit_logs
  FOR EACH ROW EXECUTE FUNCTION app.forbid_mutation();
--> statement-breakpoint

-- Approved questions are immutable (F-QB-04): only status (→ retired), served_count, stats and embedding may change.
CREATE OR REPLACE FUNCTION app.guard_approved_question() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status IN ('approved', 'retired') AND (
       NEW.stem IS DISTINCT FROM OLD.stem OR NEW.section_id IS DISTINCT FROM OLD.section_id OR
       NEW.difficulty IS DISTINCT FROM OLD.difficulty OR NEW.explanation IS DISTINCT FROM OLD.explanation OR
       NEW.department_id IS DISTINCT FROM OLD.department_id OR NEW.version IS DISTINCT FROM OLD.version OR
       (OLD.status = 'retired' AND NEW.status IS DISTINCT FROM OLD.status) OR
       (OLD.status = 'approved' AND NEW.status NOT IN ('approved', 'retired'))) THEN
    RAISE EXCEPTION 'approved question % is immutable; create a new version', OLD.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER questions_immutable_when_approved BEFORE UPDATE ON app.questions
  FOR EACH ROW EXECUTE FUNCTION app.guard_approved_question();
--> statement-breakpoint
CREATE OR REPLACE FUNCTION app.guard_approved_options() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE st app.question_status;
BEGIN
  SELECT status INTO st FROM app.questions WHERE id = COALESCE(OLD.question_id, NEW.question_id);
  IF st IN ('approved', 'retired') THEN
    RAISE EXCEPTION 'options of an approved question are immutable' USING ERRCODE = 'check_violation';
  END IF;
  RETURN COALESCE(NEW, OLD);
END $$;
--> statement-breakpoint
CREATE TRIGGER question_options_immutable BEFORE UPDATE OR DELETE ON app.question_options
  FOR EACH ROW EXECUTE FUNCTION app.guard_approved_options();

CREATE SCHEMA IF NOT EXISTS "app";
--> statement-breakpoint
CREATE TYPE "app"."difficulty" AS ENUM('easy', 'medium', 'hard');--> statement-breakpoint
CREATE TYPE "app"."exam_status" AS ENUM('draft', 'scheduled', 'live', 'closed', 'results_released', 'archived');--> statement-breakpoint
CREATE TYPE "app"."question_status" AS ENUM('draft', 'submitted', 'dept_approved', 'approved', 'changes_requested', 'rejected', 'retired');--> statement-breakpoint
CREATE TYPE "app"."role" AS ENUM('admin', 'dean', 'dept_head', 'faculty_member', 'candidate');--> statement-breakpoint
CREATE TYPE "app"."scope_type" AS ENUM('university', 'faculty', 'department');--> statement-breakpoint
CREATE TYPE "app"."security_profile" AS ENUM('LAB', 'REMOTE');--> statement-breakpoint
CREATE TYPE "app"."session_status" AS ENUM('active', 'submitted', 'expired', 'terminated', 'disqualified');--> statement-breakpoint
CREATE TABLE "app"."ai_jobs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" text NOT NULL,
	"requested_by" uuid,
	"input" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"output" jsonb,
	"model" text,
	"tokens_in" integer,
	"tokens_out" integer,
	"cost_estimate" numeric(10, 4),
	"status" text DEFAULT 'queued' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."audit_anchors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"last_audit_id" bigint NOT NULL,
	"hash" text NOT NULL,
	"anchored_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."audit_logs" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"actor_id" uuid,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" text,
	"diff" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" text,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."candidate_profiles" (
	"user_id" uuid PRIMARY KEY NOT NULL,
	"full_name" text NOT NULL,
	"phone" text NOT NULL,
	"program_id" uuid NOT NULL,
	"ssc_gpa" numeric(3, 2) NOT NULL,
	"hsc_gpa" numeric(3, 2) NOT NULL,
	"hsc_group" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidate_gpa_ck" CHECK ("app"."candidate_profiles"."ssc_gpa" between 0 and 5 and "app"."candidate_profiles"."hsc_gpa" between 0 and 5)
);
--> statement-breakpoint
CREATE TABLE "app"."departments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"faculty_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."disconnects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"offline_at" timestamp with time zone NOT NULL,
	"online_at" timestamp with time zone,
	"server_gap_sec" integer,
	"client_gap_sec" integer,
	"decision" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "disconnects_decision_ck" CHECK ("app"."disconnects"."decision" is null or "app"."disconnects"."decision" in ('resumed','disqualified','admin_allowed','expired'))
);
--> statement-breakpoint
CREATE TABLE "app"."exam_slots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"exam_id" uuid NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"capacity" integer NOT NULL,
	"location" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exam_slots_window_ck" CHECK ("app"."exam_slots"."end_at" > "app"."exam_slots"."start_at")
);
--> statement-breakpoint
CREATE TABLE "app"."exams" (
	"id" uuid PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"status" "app"."exam_status" DEFAULT 'draft' NOT NULL,
	"reg_start_at" timestamp with time zone NOT NULL,
	"reg_end_at" timestamp with time zone NOT NULL,
	"duration_min" integer NOT NULL,
	"sections" jsonb NOT NULL,
	"thresholds" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"program_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"security_profile" "app"."security_profile" DEFAULT 'REMOTE' NOT NULL,
	"violation_policy" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"reconnect_limit_sec" integer DEFAULT 120 NOT NULL,
	"max_total_offline_sec" integer,
	"webcam_required" boolean DEFAULT false NOT NULL,
	"render_mode" text DEFAULT 'text' NOT NULL,
	"seb_config_key_enc" text,
	"release_at" timestamp with time zone,
	"released_at" timestamp with time zone,
	"include_summary_in_email" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "exams_duration_ck" CHECK ("app"."exams"."duration_min" > 0),
	CONSTRAINT "exams_reg_window_ck" CHECK ("app"."exams"."reg_end_at" > "app"."exams"."reg_start_at"),
	CONSTRAINT "exams_render_mode_ck" CHECK ("app"."exams"."render_mode" in ('text','image'))
);
--> statement-breakpoint
CREATE TABLE "app"."faculties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "faculties_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "app"."integrity_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"binding" boolean DEFAULT true NOT NULL,
	"note" text NOT NULL,
	"ai_summary" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."invitations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" "citext" NOT NULL,
	"name" text NOT NULL,
	"role" "app"."role" NOT NULL,
	"scope" jsonb NOT NULL,
	"invited_by" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"accepted_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "invitations_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."notifications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid,
	"to_email" text NOT NULL,
	"exam_id" uuid,
	"channel" text DEFAULT 'email' NOT NULL,
	"template" text NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"provider_id" text,
	"attempts" integer DEFAULT 0 NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notifications_status_ck" CHECK ("app"."notifications"."status" in ('queued','sent','failed','bounced'))
);
--> statement-breakpoint
CREATE TABLE "app"."otp_codes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"purpose" text NOT NULL,
	"code_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"attempts" smallint DEFAULT 0 NOT NULL,
	"consumed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "otp_purpose_ck" CHECK ("app"."otp_codes"."purpose" in ('verify_email','reset_password'))
);
--> statement-breakpoint
CREATE TABLE "app"."proctor_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"taken_at" timestamp with time zone NOT NULL,
	"object_key" text NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."programs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"department_id" uuid NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programs_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "app"."question_comments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"question_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"body" text NOT NULL,
	"resolved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."question_options" (
	"id" uuid PRIMARY KEY NOT NULL,
	"question_id" uuid NOT NULL,
	"label" text NOT NULL,
	"text" text NOT NULL,
	"is_correct" boolean DEFAULT false NOT NULL,
	CONSTRAINT "question_options_label_ck" CHECK ("app"."question_options"."label" in ('a','b','c','d'))
);
--> statement-breakpoint
CREATE TABLE "app"."question_reviews" (
	"id" uuid PRIMARY KEY NOT NULL,
	"question_id" uuid NOT NULL,
	"stage" text NOT NULL,
	"reviewer_id" uuid NOT NULL,
	"decision" text NOT NULL,
	"from_status" "app"."question_status" NOT NULL,
	"to_status" "app"."question_status" NOT NULL,
	"comment" text DEFAULT '' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_reviews_stage_ck" CHECK ("app"."question_reviews"."stage" in ('author','dept','dean')),
	CONSTRAINT "question_reviews_decision_ck" CHECK ("app"."question_reviews"."decision" in ('submit','approve','changes_requested','reject','retire'))
);
--> statement-breakpoint
CREATE TABLE "app"."questions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"section_id" uuid NOT NULL,
	"department_id" uuid NOT NULL,
	"author_id" uuid NOT NULL,
	"status" "app"."question_status" DEFAULT 'draft' NOT NULL,
	"stem" text NOT NULL,
	"image_key" text,
	"difficulty" "app"."difficulty" NOT NULL,
	"explanation" text DEFAULT '' NOT NULL,
	"tags" text[] DEFAULT '{}'::text[] NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"parent_id" uuid,
	"embedding" vector(1536),
	"served_count" integer DEFAULT 0 NOT NULL,
	"stats" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "questions_stem_len_ck" CHECK (char_length("app"."questions"."stem") between 5 and 2000)
);
--> statement-breakpoint
CREATE TABLE "app"."refresh_tokens" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"family_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"client" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "app"."registrations" (
	"id" uuid PRIMARY KEY NOT NULL,
	"exam_id" uuid NOT NULL,
	"slot_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"seat" text,
	"status" text DEFAULT 'registered' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."result_releases" (
	"id" uuid PRIMARY KEY NOT NULL,
	"exam_id" uuid NOT NULL,
	"scheduled_at" timestamp with time zone NOT NULL,
	"executed_at" timestamp with time zone,
	"executed_by" uuid,
	"counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'scheduled' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."results" (
	"id" uuid PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"program_id" uuid NOT NULL,
	"section_scores" jsonb NOT NULL,
	"total_score" numeric(8, 2) NOT NULL,
	"total_questions" integer NOT NULL,
	"percentage" numeric(5, 2) NOT NULL,
	"eligibility" text NOT NULL,
	"failed_sections" text[] DEFAULT '{}'::text[] NOT NULL,
	"time_taken_sec" integer NOT NULL,
	"submitted_at" timestamp with time zone NOT NULL,
	"thresholds_used" jsonb NOT NULL,
	"status" text DEFAULT 'withheld' NOT NULL,
	"disqualified" boolean DEFAULT false NOT NULL,
	"integrity_status" text DEFAULT 'clear' NOT NULL,
	"history" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "results_session_id_unique" UNIQUE("session_id"),
	CONSTRAINT "results_percentage_ck" CHECK ("app"."results"."percentage" between 0 and 100),
	CONSTRAINT "results_status_ck" CHECK ("app"."results"."status" in ('withheld','released')),
	CONSTRAINT "results_eligibility_ck" CHECK ("app"."results"."eligibility" in ('ELIGIBLE','CONDITIONALLY_ELIGIBLE','NOT_ELIGIBLE')),
	CONSTRAINT "results_integrity_ck" CHECK ("app"."results"."integrity_status" in ('clear','flagged','pending_review','cleared','suspicious','disqualified'))
);
--> statement-breakpoint
CREATE TABLE "app"."sections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"sort" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sections_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "app"."session_answers" (
	"session_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"option_id" uuid,
	"flagged" boolean DEFAULT false NOT NULL,
	"visited" boolean DEFAULT true NOT NULL,
	"time_ms" integer DEFAULT 0 NOT NULL,
	"seq" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "session_answers_session_id_question_id_pk" PRIMARY KEY("session_id","question_id")
);
--> statement-breakpoint
CREATE TABLE "app"."session_events" (
	"id" bigserial PRIMARY KEY NOT NULL,
	"session_id" uuid NOT NULL,
	"type" text NOT NULL,
	"seq" integer,
	"client_ts" timestamp with time zone,
	"server_ts" timestamp with time zone DEFAULT now() NOT NULL,
	"payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"prev_hash" text NOT NULL,
	"hash" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"registration_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"candidate_id" uuid NOT NULL,
	"status" "app"."session_status" DEFAULT 'active' NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"deadline_at" timestamp with time zone NOT NULL,
	"submitted_at" timestamp with time zone,
	"paper" jsonb NOT NULL,
	"session_key_enc" text NOT NULL,
	"device_id" text NOT NULL,
	"ip" text,
	"user_agent" text,
	"seb_verified" boolean DEFAULT false NOT NULL,
	"declaration_at" timestamp with time zone NOT NULL,
	"last_seq" integer DEFAULT 0 NOT NULL,
	"offline_total_sec" integer DEFAULT 0 NOT NULL,
	"resume_count" integer DEFAULT 0 NOT NULL,
	"risk_score" numeric(8, 2) DEFAULT 0 NOT NULL,
	"risk_level" text DEFAULT 'low' NOT NULL,
	"violation_counts" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"terminated_reason" text,
	"extended_sec" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_registration_id_unique" UNIQUE("registration_id"),
	CONSTRAINT "sessions_deadline_ck" CHECK ("app"."sessions"."deadline_at" > "app"."sessions"."started_at"),
	CONSTRAINT "sessions_risk_level_ck" CHECK ("app"."sessions"."risk_level" in ('low','medium','high'))
);
--> statement-breakpoint
CREATE TABLE "app"."settings" (
	"key" text PRIMARY KEY NOT NULL,
	"value" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"secret_enc" "bytea",
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app"."staff_scopes" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"scope_type" "app"."scope_type" NOT NULL,
	"faculty_id" uuid,
	"department_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "staff_scopes_shape_ck" CHECK (("app"."staff_scopes"."scope_type" = 'university' and "app"."staff_scopes"."faculty_id" is null and "app"."staff_scopes"."department_id" is null)
        or ("app"."staff_scopes"."scope_type" = 'faculty' and "app"."staff_scopes"."faculty_id" is not null and "app"."staff_scopes"."department_id" is null)
        or ("app"."staff_scopes"."scope_type" = 'department' and "app"."staff_scopes"."department_id" is not null))
);
--> statement-breakpoint
CREATE TABLE "app"."users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" "citext" NOT NULL,
	"name" text NOT NULL,
	"password_hash" text NOT NULL,
	"role" "app"."role" NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"email_verified_at" timestamp with time zone,
	"totp_secret_enc" text,
	"totp_enabled" boolean DEFAULT false NOT NULL,
	"recovery_codes" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"failed_logins" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email"),
	CONSTRAINT "users_status_ck" CHECK ("app"."users"."status" in ('active','disabled'))
);
--> statement-breakpoint
ALTER TABLE "app"."ai_jobs" ADD CONSTRAINT "ai_jobs_requested_by_users_id_fk" FOREIGN KEY ("requested_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."candidate_profiles" ADD CONSTRAINT "candidate_profiles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."candidate_profiles" ADD CONSTRAINT "candidate_profiles_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "app"."programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."departments" ADD CONSTRAINT "departments_faculty_id_faculties_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "app"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."disconnects" ADD CONSTRAINT "disconnects_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."exam_slots" ADD CONSTRAINT "exam_slots_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "app"."exams"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."exams" ADD CONSTRAINT "exams_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."integrity_reviews" ADD CONSTRAINT "integrity_reviews_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."integrity_reviews" ADD CONSTRAINT "integrity_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."invitations" ADD CONSTRAINT "invitations_invited_by_users_id_fk" FOREIGN KEY ("invited_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."notifications" ADD CONSTRAINT "notifications_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."otp_codes" ADD CONSTRAINT "otp_codes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."proctor_snapshots" ADD CONSTRAINT "proctor_snapshots_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."programs" ADD CONSTRAINT "programs_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "app"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."question_comments" ADD CONSTRAINT "question_comments_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "app"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."question_comments" ADD CONSTRAINT "question_comments_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."question_options" ADD CONSTRAINT "question_options_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "app"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."question_reviews" ADD CONSTRAINT "question_reviews_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "app"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."question_reviews" ADD CONSTRAINT "question_reviews_reviewer_id_users_id_fk" FOREIGN KEY ("reviewer_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."questions" ADD CONSTRAINT "questions_section_id_sections_id_fk" FOREIGN KEY ("section_id") REFERENCES "app"."sections"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."questions" ADD CONSTRAINT "questions_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "app"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."questions" ADD CONSTRAINT "questions_author_id_users_id_fk" FOREIGN KEY ("author_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."registrations" ADD CONSTRAINT "registrations_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "app"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."registrations" ADD CONSTRAINT "registrations_slot_id_exam_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "app"."exam_slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."registrations" ADD CONSTRAINT "registrations_candidate_id_users_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."result_releases" ADD CONSTRAINT "result_releases_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "app"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."result_releases" ADD CONSTRAINT "result_releases_executed_by_users_id_fk" FOREIGN KEY ("executed_by") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."results" ADD CONSTRAINT "results_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."results" ADD CONSTRAINT "results_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "app"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."results" ADD CONSTRAINT "results_candidate_id_users_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."results" ADD CONSTRAINT "results_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "app"."programs"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_answers" ADD CONSTRAINT "session_answers_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_answers" ADD CONSTRAINT "session_answers_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "app"."questions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."session_events" ADD CONSTRAINT "session_events_session_id_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "app"."sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_registration_id_registrations_id_fk" FOREIGN KEY ("registration_id") REFERENCES "app"."registrations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_exam_id_exams_id_fk" FOREIGN KEY ("exam_id") REFERENCES "app"."exams"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."sessions" ADD CONSTRAINT "sessions_candidate_id_users_id_fk" FOREIGN KEY ("candidate_id") REFERENCES "app"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."staff_scopes" ADD CONSTRAINT "staff_scopes_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "app"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."staff_scopes" ADD CONSTRAINT "staff_scopes_faculty_id_faculties_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "app"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app"."staff_scopes" ADD CONSTRAINT "staff_scopes_department_id_departments_id_fk" FOREIGN KEY ("department_id") REFERENCES "app"."departments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "audit_logs_entity_idx" ON "app"."audit_logs" USING btree ("entity","entity_id");--> statement-breakpoint
CREATE INDEX "audit_logs_at_idx" ON "app"."audit_logs" USING btree ("at");--> statement-breakpoint
CREATE INDEX "candidate_profiles_program_idx" ON "app"."candidate_profiles" USING btree ("program_id");--> statement-breakpoint
CREATE UNIQUE INDEX "departments_faculty_code_uq" ON "app"."departments" USING btree ("faculty_id","code");--> statement-breakpoint
CREATE INDEX "disconnects_session_idx" ON "app"."disconnects" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "exam_slots_exam_idx" ON "app"."exam_slots" USING btree ("exam_id");--> statement-breakpoint
CREATE INDEX "notifications_status_idx" ON "app"."notifications" USING btree ("status");--> statement-breakpoint
CREATE INDEX "notifications_exam_idx" ON "app"."notifications" USING btree ("exam_id","template");--> statement-breakpoint
CREATE INDEX "otp_user_purpose_idx" ON "app"."otp_codes" USING btree ("user_id","purpose");--> statement-breakpoint
CREATE UNIQUE INDEX "question_options_label_uq" ON "app"."question_options" USING btree ("question_id","label");--> statement-breakpoint
CREATE INDEX "question_reviews_question_idx" ON "app"."question_reviews" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "questions_status_section_difficulty_idx" ON "app"."questions" USING btree ("status","section_id","difficulty");--> statement-breakpoint
CREATE INDEX "questions_department_idx" ON "app"."questions" USING btree ("department_id");--> statement-breakpoint
CREATE INDEX "questions_author_idx" ON "app"."questions" USING btree ("author_id");--> statement-breakpoint
CREATE INDEX "questions_embedding_hnsw" ON "app"."questions" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_idx" ON "app"."refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "refresh_tokens_family_idx" ON "app"."refresh_tokens" USING btree ("family_id");--> statement-breakpoint
CREATE UNIQUE INDEX "registrations_exam_candidate_uq" ON "app"."registrations" USING btree ("exam_id","candidate_id");--> statement-breakpoint
CREATE INDEX "registrations_exam_status_idx" ON "app"."registrations" USING btree ("exam_id","status");--> statement-breakpoint
CREATE INDEX "registrations_slot_idx" ON "app"."registrations" USING btree ("slot_id");--> statement-breakpoint
CREATE INDEX "results_merit_idx" ON "app"."results" USING btree ("exam_id","program_id","percentage" DESC NULLS LAST,"time_taken_sec");--> statement-breakpoint
CREATE INDEX "results_candidate_idx" ON "app"."results" USING btree ("candidate_id");--> statement-breakpoint
CREATE INDEX "session_events_session_idx" ON "app"."session_events" USING btree ("session_id","id");--> statement-breakpoint
CREATE INDEX "sessions_status_deadline_idx" ON "app"."sessions" USING btree ("status","deadline_at");--> statement-breakpoint
CREATE INDEX "sessions_exam_idx" ON "app"."sessions" USING btree ("exam_id");--> statement-breakpoint
CREATE INDEX "sessions_candidate_idx" ON "app"."sessions" USING btree ("candidate_id");--> statement-breakpoint
CREATE INDEX "staff_scopes_user_idx" ON "app"."staff_scopes" USING btree ("user_id");
-- Extensions and schema (§8). On Supabase these extensions live in the `extensions` schema (already on search_path).
CREATE SCHEMA IF NOT EXISTS app;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS vector;

DROP INDEX "app"."questions_embedding_hnsw";--> statement-breakpoint
ALTER TABLE "app"."questions" ALTER COLUMN "embedding" SET DATA TYPE vector;--> statement-breakpoint
ALTER TABLE "app"."exams" ADD COLUMN "ip_allowlist" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."questions" ADD COLUMN "embedding_model" text;
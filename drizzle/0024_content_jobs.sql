CREATE TYPE "public"."content_job_status" AS ENUM('queued', 'running', 'succeeded', 'failed', 'cancelled');--> statement-breakpoint
CREATE TYPE "public"."content_job_type" AS ENUM('import_extract');--> statement-breakpoint
ALTER TYPE "public"."import_status" ADD VALUE 'processing' BEFORE 'extracted';--> statement-breakpoint
CREATE TABLE "content_jobs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"type" "content_job_type" NOT NULL,
	"status" "content_job_status" DEFAULT 'queued' NOT NULL,
	"input" jsonb NOT NULL,
	"cursor" jsonb,
	"progress" integer DEFAULT 0 NOT NULL,
	"step_label" text DEFAULT 'Waiting to start' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 3 NOT NULL,
	"last_error" text,
	"run_after" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" uuid,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "content_jobs_progress_range" CHECK ("content_jobs"."progress" between 0 and 100),
	CONSTRAINT "content_jobs_attempts_range" CHECK ("content_jobs"."attempts" >= 0 and "content_jobs"."max_attempts" >= 1)
);
--> statement-breakpoint
ALTER TABLE "import_drafts" ADD COLUMN "job_id" uuid;--> statement-breakpoint
ALTER TABLE "content_jobs" ADD CONSTRAINT "content_jobs_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "content_jobs_owner_id_idx" ON "content_jobs" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "content_jobs_runnable_idx" ON "content_jobs" USING btree ("run_after") WHERE "content_jobs"."status" in ('queued', 'running');--> statement-breakpoint
ALTER TABLE "import_drafts" ADD CONSTRAINT "import_drafts_job_id_content_jobs_id_fk" FOREIGN KEY ("job_id") REFERENCES "public"."content_jobs"("id") ON DELETE set null ON UPDATE no action;
CREATE TYPE "public"."attempt_checker" AS ENUM('server', 'self');--> statement-breakpoint
ALTER TYPE "public"."question_type" ADD VALUE 'write_code';--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "checked_by" "attempt_checker" DEFAULT 'server' NOT NULL;
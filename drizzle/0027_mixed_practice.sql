CREATE TYPE "public"."error_kind" AS ENUM('method_selection', 'execution', 'none');--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "chosen_concept_id" uuid;--> statement-breakpoint
ALTER TABLE "attempts" ADD COLUMN "error_kind" "error_kind";--> statement-breakpoint
ALTER TABLE "study_sessions" ADD COLUMN "item_meta" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "study_sessions" ADD COLUMN "focus_concept_id" uuid;
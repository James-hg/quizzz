CREATE TABLE "solution_steps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"solution_id" uuid NOT NULL,
	"ordinal" smallint NOT NULL,
	"instruction" text NOT NULL,
	"code" text NOT NULL,
	"explanation" text DEFAULT '' NOT NULL,
	"alternatives" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"depends_on" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source_segment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	CONSTRAINT "solution_steps_ordinal_uq" UNIQUE("solution_id","ordinal")
);
--> statement-breakpoint
CREATE TABLE "worked_solutions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_revision_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"method_label" text NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"status" text DEFAULT 'unreviewed' NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "worked_solutions_status_chk" CHECK ("worked_solutions"."status" in ('unreviewed', 'human_reviewed', 'superseded')),
	CONSTRAINT "worked_solutions_origin_chk" CHECK ("worked_solutions"."origin" in ('manual', 'ai_proposed', 'sample'))
);
--> statement-breakpoint
ALTER TABLE "solution_steps" ADD CONSTRAINT "solution_steps_solution_id_worked_solutions_id_fk" FOREIGN KEY ("solution_id") REFERENCES "public"."worked_solutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worked_solutions" ADD CONSTRAINT "worked_solutions_question_revision_id_question_revisions_id_fk" FOREIGN KEY ("question_revision_id") REFERENCES "public"."question_revisions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "worked_solutions" ADD CONSTRAINT "worked_solutions_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "worked_solutions_revision_idx" ON "worked_solutions" USING btree ("question_revision_id");--> statement-breakpoint
CREATE INDEX "worked_solutions_owner_idx" ON "worked_solutions" USING btree ("owner_id");
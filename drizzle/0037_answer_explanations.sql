CREATE TABLE "answer_explanations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"attempt_id" uuid NOT NULL,
	"disclosure" text NOT NULL,
	"content" jsonb,
	"source_segment_ids" uuid[] DEFAULT '{}'::uuid[] NOT NULL,
	"provider" text,
	"model" text,
	"prompt_version" text,
	"latency_ms" integer,
	"helpful" boolean,
	"claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "answer_explanations_attempt_uq" UNIQUE("attempt_id","disclosure"),
	CONSTRAINT "answer_explanations_disclosure_chk" CHECK ("answer_explanations"."disclosure" in ('verdict', 'full'))
);
--> statement-breakpoint
ALTER TABLE "answer_explanations" ADD CONSTRAINT "answer_explanations_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "answer_explanations" ADD CONSTRAINT "answer_explanations_attempt_id_attempts_id_fk" FOREIGN KEY ("attempt_id") REFERENCES "public"."attempts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "answer_explanations_user_id_idx" ON "answer_explanations" USING btree ("user_id");
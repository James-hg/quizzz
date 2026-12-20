ALTER TYPE "public"."content_job_type" ADD VALUE 'suggest_concepts';--> statement-breakpoint
CREATE TABLE "concept_contrasts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"concept_a_id" uuid NOT NULL,
	"concept_b_id" uuid NOT NULL,
	"distinguishing_clue" text NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"approved" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "concept_contrasts_pair_uq" UNIQUE("concept_a_id","concept_b_id"),
	CONSTRAINT "concept_contrasts_order_chk" CHECK ("concept_contrasts"."concept_a_id" < "concept_contrasts"."concept_b_id"),
	CONSTRAINT "concept_contrasts_clue_chk" CHECK (length(btrim("concept_contrasts"."distinguishing_clue")) > 0),
	CONSTRAINT "concept_contrasts_origin_chk" CHECK ("concept_contrasts"."origin" in ('manual', 'ai_proposed'))
);
--> statement-breakpoint
CREATE TABLE "question_concepts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"role" text DEFAULT 'primary' NOT NULL,
	"origin" text DEFAULT 'manual' NOT NULL,
	"approved" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "question_concepts_uq" UNIQUE("question_id","concept_id"),
	CONSTRAINT "question_concepts_role_chk" CHECK ("question_concepts"."role" in ('primary', 'secondary')),
	CONSTRAINT "question_concepts_origin_chk" CHECK ("question_concepts"."origin" in ('manual', 'ai_proposed'))
);
--> statement-breakpoint
ALTER TABLE "concepts" ADD COLUMN "description" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "concepts" ADD COLUMN "method_tags" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "concepts" ADD COLUMN "origin" text DEFAULT 'manual' NOT NULL;--> statement-breakpoint
ALTER TABLE "concepts" ADD COLUMN "approved" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "concept_contrasts" ADD CONSTRAINT "concept_contrasts_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_contrasts" ADD CONSTRAINT "concept_contrasts_concept_a_id_concepts_id_fk" FOREIGN KEY ("concept_a_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "concept_contrasts" ADD CONSTRAINT "concept_contrasts_concept_b_id_concepts_id_fk" FOREIGN KEY ("concept_b_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_concepts" ADD CONSTRAINT "question_concepts_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "question_concepts" ADD CONSTRAINT "question_concepts_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "concept_contrasts_course_idx" ON "concept_contrasts" USING btree ("course_id");--> statement-breakpoint
CREATE INDEX "question_concepts_concept_idx" ON "question_concepts" USING btree ("concept_id");--> statement-breakpoint
ALTER TABLE "concepts" ADD CONSTRAINT "concepts_origin_chk" CHECK ("concepts"."origin" in ('manual', 'ai_proposed'));
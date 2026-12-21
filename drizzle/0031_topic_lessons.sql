CREATE TABLE "lesson_predictions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"lesson_id" uuid NOT NULL,
	"ordinal" smallint NOT NULL,
	"question_id" uuid NOT NULL,
	"question_revision_id" uuid NOT NULL,
	"segment_ids" uuid[] NOT NULL,
	"answer" text,
	"response" jsonb,
	"resolved_at" timestamp with time zone,
	CONSTRAINT "lesson_predictions_ordinal_uq" UNIQUE("lesson_id","ordinal"),
	CONSTRAINT "lesson_predictions_answer_chk" CHECK ("lesson_predictions"."answer" is null or "lesson_predictions"."answer" in ('predicted', 'unsure', 'skipped'))
);
--> statement-breakpoint
CREATE TABLE "topic_lessons" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"concept_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"completed_at" timestamp with time zone,
	"check_due_at" timestamp with time zone,
	"checked_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "lesson_predictions" ADD CONSTRAINT "lesson_predictions_lesson_id_topic_lessons_id_fk" FOREIGN KEY ("lesson_id") REFERENCES "public"."topic_lessons"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_predictions" ADD CONSTRAINT "lesson_predictions_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_predictions" ADD CONSTRAINT "lesson_predictions_question_revision_id_question_revisions_id_fk" FOREIGN KEY ("question_revision_id") REFERENCES "public"."question_revisions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_lessons" ADD CONSTRAINT "topic_lessons_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_lessons" ADD CONSTRAINT "topic_lessons_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "topic_lessons" ADD CONSTRAINT "topic_lessons_concept_id_concepts_id_fk" FOREIGN KEY ("concept_id") REFERENCES "public"."concepts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lesson_predictions_question_idx" ON "lesson_predictions" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "topic_lessons_user_idx" ON "topic_lessons" USING btree ("user_id","course_id");
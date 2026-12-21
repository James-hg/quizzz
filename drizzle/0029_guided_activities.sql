CREATE TABLE "guided_activities" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"source_question_id" uuid,
	"solution_id" uuid NOT NULL,
	"level" smallint NOT NULL,
	"completed" jsonb NOT NULL,
	"misses" smallint DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "guided_activities_status_chk" CHECK ("guided_activities"."status" in ('active', 'completed'))
);
--> statement-breakpoint
CREATE TABLE "step_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"activity_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"answer" text NOT NULL,
	"matched" boolean NOT NULL,
	"idempotency_key" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "step_attempts_user_key_uq" UNIQUE("user_id","idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "guided_activities" ADD CONSTRAINT "guided_activities_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_activities" ADD CONSTRAINT "guided_activities_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_activities" ADD CONSTRAINT "guided_activities_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "guided_activities" ADD CONSTRAINT "guided_activities_solution_id_worked_solutions_id_fk" FOREIGN KEY ("solution_id") REFERENCES "public"."worked_solutions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_attempts" ADD CONSTRAINT "step_attempts_activity_id_guided_activities_id_fk" FOREIGN KEY ("activity_id") REFERENCES "public"."guided_activities"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "step_attempts" ADD CONSTRAINT "step_attempts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "guided_activities_user_idx" ON "guided_activities" USING btree ("user_id","course_id");--> statement-breakpoint
CREATE INDEX "guided_activities_question_idx" ON "guided_activities" USING btree ("question_id");--> statement-breakpoint
CREATE INDEX "step_attempts_activity_idx" ON "step_attempts" USING btree ("activity_id");
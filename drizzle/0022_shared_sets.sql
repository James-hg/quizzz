ALTER TYPE "public"."question_set_origin" ADD VALUE 'shared';--> statement-breakpoint
CREATE TABLE "shared_sets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"owner_id" uuid NOT NULL,
	"question_set_id" uuid NOT NULL,
	"code" text NOT NULL,
	"title" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "shared_sets_code_uq" UNIQUE("code")
);
--> statement-breakpoint
ALTER TABLE "question_sets" ADD COLUMN "shared_set_id" uuid;--> statement-breakpoint
ALTER TABLE "shared_sets" ADD CONSTRAINT "shared_sets_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shared_sets" ADD CONSTRAINT "shared_sets_question_set_id_question_sets_id_fk" FOREIGN KEY ("question_set_id") REFERENCES "public"."question_sets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shared_sets_question_set_id_idx" ON "shared_sets" USING btree ("question_set_id");--> statement-breakpoint
CREATE UNIQUE INDEX "shared_sets_live_uq" ON "shared_sets" USING btree ("question_set_id") WHERE "shared_sets"."revoked_at" is null;--> statement-breakpoint
ALTER TABLE "question_sets" ADD CONSTRAINT "question_sets_shared_set_id_shared_sets_id_fk" FOREIGN KEY ("shared_set_id") REFERENCES "public"."shared_sets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "question_sets_owner_shared_uq" ON "question_sets" USING btree ("owner_id","shared_set_id") WHERE "question_sets"."shared_set_id" is not null;
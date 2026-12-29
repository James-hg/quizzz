CREATE TABLE "feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"message" text NOT NULL,
	"may_email" boolean DEFAULT false NOT NULL,
	"page" text,
	"browser" text,
	"release" text,
	"status" text DEFAULT 'new' NOT NULL,
	"reply" text,
	"replied_at" timestamp with time zone,
	"client_key" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "feedback_user_client_key_uq" UNIQUE("user_id","client_key"),
	CONSTRAINT "feedback_kind_chk" CHECK ("feedback"."kind" in ('broken', 'confusing', 'idea', 'like')),
	CONSTRAINT "feedback_status_chk" CHECK ("feedback"."status" in ('new', 'seen', 'planned', 'done')),
	CONSTRAINT "feedback_message_chk" CHECK (char_length("feedback"."message") between 1 and 2000)
);
--> statement-breakpoint
ALTER TABLE "feedback" ADD CONSTRAINT "feedback_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "feedback_user_created_idx" ON "feedback" USING btree ("user_id","created_at");
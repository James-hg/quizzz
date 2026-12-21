ALTER TYPE "public"."revision_origin" ADD VALUE 'template_variant';--> statement-breakpoint
CREATE TABLE "generated_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"parent_question_id" uuid NOT NULL,
	"question_id" uuid NOT NULL,
	"params" jsonb NOT NULL,
	"params_key" text NOT NULL,
	"validation_status" text DEFAULT 'validated' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "generated_variants_values_uq" UNIQUE("parent_question_id","params_key"),
	CONSTRAINT "generated_variants_question_uq" UNIQUE("question_id")
);
--> statement-breakpoint
CREATE TABLE "variant_templates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"question_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"spec" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "variant_templates_question_uq" UNIQUE("question_id")
);
--> statement-breakpoint
ALTER TABLE "generated_variants" ADD CONSTRAINT "generated_variants_parent_question_id_questions_id_fk" FOREIGN KEY ("parent_question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "generated_variants" ADD CONSTRAINT "generated_variants_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_templates" ADD CONSTRAINT "variant_templates_question_id_questions_id_fk" FOREIGN KEY ("question_id") REFERENCES "public"."questions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "variant_templates" ADD CONSTRAINT "variant_templates_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"full_name" text NOT NULL,
	"company" text,
	"company_key" text,
	"position" text,
	"email" text,
	"profile_url" text,
	"connected_on" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "fit_feedback" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "fit_note" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "warm_intro" text;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "connections_user_company_idx" ON "connections" USING btree ("user_id","company_key");
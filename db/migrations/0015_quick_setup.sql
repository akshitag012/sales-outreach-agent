CREATE TABLE "quick_setups" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"company" text,
	"website" text,
	"notes" text,
	"use_email" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'idle' NOT NULL,
	"progress" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"error" text,
	"offer" text,
	"requested_at" timestamp with time zone,
	"built_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "setup_documents" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"text" text,
	"data" "bytea",
	"status" text DEFAULT 'ready' NOT NULL,
	"found" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "relation" text DEFAULT 'current' NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "about" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "work" text;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "nameable" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "clients" ADD COLUMN "edited" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "company_profile" jsonb;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "company_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "company_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "reason_kind" text;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "client_match" jsonb;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "created_by" uuid;--> statement-breakpoint
ALTER TABLE "quick_setups" ADD CONSTRAINT "quick_setups_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "setup_documents" ADD CONSTRAINT "setup_documents_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "quick_setups_user_idx" ON "quick_setups" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "setup_documents_user_idx" ON "setup_documents" USING btree ("user_id");--> statement-breakpoint
-- A proposal alone is a conversation, as a new email scan says too.
UPDATE "clients" SET "relation" = 'talking' WHERE "evidence_type" = 'proposal';--> statement-breakpoint
-- A company the user removed stays removed after the next scan.
UPDATE "clients" SET "edited" = true WHERE "kept" = false;

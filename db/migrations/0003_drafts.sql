ALTER TABLE "leads" ADD COLUMN "draft_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "draft_error" text;
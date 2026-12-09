ALTER TABLE "icp_versions" ADD COLUMN "status" text DEFAULT 'saved' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "discovery_status" text DEFAULT 'idle' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "discovery_error" text;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "discovered_at" timestamp with time zone;
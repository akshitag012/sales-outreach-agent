ALTER TABLE "users" ADD COLUMN "digest_email_enabled" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "digest_email_offered" boolean DEFAULT false NOT NULL;
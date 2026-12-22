ALTER TABLE "leads" ADD COLUMN "ooo_until" date;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ooo_stated" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "leads" ADD COLUMN "ooo_seen_at" timestamp with time zone;
ALTER TABLE "research_runs" ALTER COLUMN "lead_target" SET DEFAULT 5;--> statement-breakpoint
ALTER TABLE "users" ALTER COLUMN "lead_target" SET DEFAULT 5;--> statement-breakpoint
-- Users still on the old default of 10 move to 5 leads a day (Dec 2026 cost review).
UPDATE "users" SET "lead_target" = 5 WHERE "lead_target" = 10;
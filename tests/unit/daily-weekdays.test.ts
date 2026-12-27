import { eq } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import { startDailyResearch } from "@/jobs/handlers";
import { isWeekend } from "@/lib/today";
import { createUser, testDb, userWithIcp } from "../helpers";

describe("Daily research runs on weekdays only, 5 leads by default", () => {
  it("new users default to 5 leads a run", async () => {
    const db = await testDb();
    expect((await createUser(db, "five@acme.test")).leadTarget).toBe(5);
  });

  it("reads the weekday in the user's own time zone", () => {
    // Friday 20:00 UTC is already Saturday 01:30 in Kolkata.
    const fridayNightUtc = new Date("2026-12-25T20:00:00Z");
    expect(isWeekend(fridayNightUtc, "UTC")).toBe(false);
    expect(isWeekend(fridayNightUtc, "Asia/Kolkata")).toBe(true);
    expect(isWeekend(new Date("2026-12-28T04:00:00Z"), "Asia/Kolkata")).toBe(false); // Monday
  });

  it("starts no research run on Saturday or Sunday, and one on a weekday", async () => {
    const db = await testDb();
    const { user } = await userWithIcp(db);
    await db.update(s.users).set({ dailyRunEnabled: true, timeZone: "Asia/Kolkata" }).where(eq(s.users.id, user.id));
    expect(await startDailyResearch(db, user.id, new Date("2026-12-26T03:30:00Z"))).toBeNull(); // Saturday 9 AM IST
    expect(await startDailyResearch(db, user.id, new Date("2026-12-27T03:30:00Z"))).toBeNull(); // Sunday
    const runId = await startDailyResearch(db, user.id, new Date("2026-12-28T03:30:00Z")); // Monday
    expect(runId).toBeTruthy();
    const runs = await db.select().from(s.researchRuns).where(eq(s.researchRuns.userId, user.id));
    expect(runs).toHaveLength(1);
  });
});

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as s from "@/db/schema";
import type { Db } from "@/db";
import { setFixtureHandler } from "@/lib/anthropic/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { encrypt } from "@/lib/crypto";
import { checkProfile, linkedinMatches } from "@/lib/services/person-profile";
import { createRun, executeRun } from "@/lib/services/research";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => setFixtureHandler("person_profile", undefined));

async function run(userId: string, google: Parameters<typeof executeRun>[2]["google"]) {
  const r = await createRun(db, userId);
  await executeRun(db, r.id, { google, checkUrl: fixtureCheckUrl });
  return db.select().from(s.leads).where(eq(s.leads.userId, userId));
}

describe("LinkedIn URL and About profile (R2, R5)", () => {
  it("matches a LinkedIn result only when its title names the person and the company", () => {
    const r = (title: string, url = "https://www.linkedin.com/in/x") => ({ url, title });
    expect(linkedinMatches(r("Nandini Rao - CHRO - Veridian Infotech | LinkedIn"), "Nandini Rao", "Veridian Infotech Pvt Ltd", "veridian.in")).toBe(true);
    expect(linkedinMatches(r("Nandini Rao – CHRO – Veridian | LinkedIn"), "Nandini Rao", "Veridian Infotech", "veridian.in")).toBe(true);
    expect(linkedinMatches(r("Nandini Rao - Designer - Other Co | LinkedIn"), "Nandini Rao", "Veridian Infotech", "veridian.in")).toBe(false);
    expect(linkedinMatches(r("Nandini Iyer - CHRO - Veridian Infotech | LinkedIn"), "Nandini Rao", "Veridian Infotech", "veridian.in")).toBe(false);
    expect(linkedinMatches(r("Nandini Rao - CHRO - Veridian", "https://veridian.in/team"), "Nandini Rao", "Veridian", "veridian.in")).toBe(false);
  });

  it("keeps About lines only with a non-LinkedIn search result as source; the rest become Guess", () => {
    const p = checkProfile(
      {
        linkedinUrl: "https://www.linkedin.com/in/made-up",
        about: [
          { text: "CHRO since 2022.", url: "https://veridian.in/team", date: "2026-01-02", guess: false },
          { text: "Posted about benefits.", url: "https://www.linkedin.com/in/nandini-rao", date: "2026-11-01", guess: false },
          { text: "Spoke at a conference.", url: "https://not-a-result.test/x", date: null, guess: false },
          { text: "Likely owns benefits budget.", url: null, date: null, guess: true },
          { text: "A fifth line is dropped.", url: null, date: null, guess: true },
        ],
      },
      [
        { url: "https://veridian.in/team", title: "Team" },
        { url: "https://www.linkedin.com/in/nandini-rao", title: "Nandini Rao - CHRO - Veridian Infotech | LinkedIn" },
      ],
      { name: "Nandini Rao", company: "Veridian Infotech", domain: "veridian.in" },
    );
    expect(p.linkedinUrl).toBe("https://www.linkedin.com/in/nandini-rao");
    expect(p.linkedinSource).toContain("Veridian Infotech | LinkedIn");
    expect(p.about).toEqual([
      { text: "CHRO since 2022.", url: "https://veridian.in/team", date: "2026-01-02", guess: false },
      { text: "Posted about benefits.", url: null, date: null, guess: true },
      { text: "Spoke at a conference.", url: null, date: null, guess: true },
      { text: "Likely owns benefits budget.", url: null, date: null, guess: true },
    ]);
  });

  it("every researched lead gets an About; LinkedIn comes from a matching result, never the same-name decoy", async () => {
    const { user, google } = await userWithIcp(db);
    const rows = await run(user.id, google);
    expect(rows.length).toBeGreaterThan(0);
    for (const l of rows) {
      expect(l.about!.length).toBeGreaterThanOrEqual(2);
      expect(l.about!.some((a) => !a.guess && a.url)).toBe(true);
      if (l.linkedinUrl) {
        expect(l.linkedinUrl).not.toMatch(/-consulting$/);
        expect(l.linkedinSource).toContain(l.company);
      }
    }
    expect(rows.find((l) => l.company === "KiteKart")!.linkedinUrl).toBeNull(); // no match and no provider key
    // About lines from evidence are available to the drafting quality check.
    const helio = rows.find((l) => l.company === "Helio Health")!;
    const ev = await db.select().from(s.evidence).where(eq(s.evidence.leadId, helio.id));
    expect(ev.some((e) => e.kind === "stakeholder" && e.url.endsWith("/talk"))).toBe(true);
  });

  it("uses Apollo's LinkedIn URL as the second source when search finds none", async () => {
    const { user, google } = await userWithIcp(db);
    await db.update(s.users).set({ enrichmentProvider: "apollo", enrichmentKeyEnc: encrypt("test-key") }).where(eq(s.users.id, user.id));
    const rows = await run(user.id, google);
    const kite = rows.find((l) => l.company === "KiteKart")!;
    expect(kite).toMatchObject({ linkedinUrl: "https://www.linkedin.com/in/farhan-ali-kitekart", linkedinSource: "apollo" });
  });
});

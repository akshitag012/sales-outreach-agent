import { describe, expect, it } from "vitest";
import { buildMailbox, scenarioFor } from "@/lib/google/mailbox";
import { SAMPLE_BUSINESSES } from "@/lib/google/sample-businesses";
import { discoverClients } from "@/lib/services/discovery";
import { findVoiceCandidates } from "@/lib/services/voice";
import { connectedUser, testDb } from "../helpers";
import { clients } from "@/db/schema";
import { eq } from "drizzle-orm";

const domainOf = (a: string) => a.replace(/.*<|>.*/g, "").split("@")[1] ?? "";

describe("demo sample businesses", () => {
  it("picks the business from the test email and keeps the old scenarios", () => {
    expect(scenarioFor("portea@acme.test")).toBe("portea");
    expect(scenarioFor("coaching2@acme.test")).toBe("coaching");
    expect(scenarioFor("demo@acme.test")).toBe("default");
    expect(scenarioFor("empty1@acme.test")).toBe("empty");
  });

  for (const key of ["portea", "coaching"] as const) {
    const b = SAMPLE_BUSINESSES[key];

    it(`${key}: uses only fictional .test companies and people`, () => {
      const box = buildMailbox(`${key}@acme.test`);
      const external = box.messages
        .flatMap((m) => [m.from, ...m.to])
        .map(domainOf)
        .filter((d) => d !== "acme.test" && !["notion.so", "substack.com", "gmail.com"].includes(d));
      expect(external.length).toBeGreaterThan(20);
      for (const d of external) expect(d).toMatch(/\.test$/);
      expect(b.clients.length).toBeGreaterThanOrEqual(8);
      expect(b.clients.length).toBeLessThanOrEqual(12);
      // Amounts read as Indian business mail.
      expect(box.messages.some((m) => /INR \d/.test(m.body))).toBe(true);
    });

    it(`${key}: discovery finds every client and no prospect`, async () => {
      const db = await testDb();
      const { user, google } = await connectedUser(db, `${key}@acme.test`);
      await discoverClients(db, user.id, google);
      const found = await db.query.clients.findMany({ where: eq(clients.userId, user.id) });
      const domains = found.map((c) => c.domain).sort();
      expect(domains).toEqual(b.clients.map((c) => c.domain).sort());
    });

    it(`${key}: outreach that got replies is offered for voice learning`, async () => {
      const db = await testDb();
      const { user, google } = await connectedUser(db, `${key}@acme.test`);
      await discoverClients(db, user.id, google);
      const voice = await findVoiceCandidates(db, user.id, google);
      expect(voice.map((v) => domainOf(v.to)).sort()).toEqual(b.outreach.map((o) => o.domain).sort());
      expect(voice.filter((v) => v.words <= 40).map((v) => v.to)).toEqual([]);
    });
  }
});

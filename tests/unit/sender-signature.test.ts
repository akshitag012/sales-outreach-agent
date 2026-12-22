import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureLog } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { draftLeads, requestDrafts } from "@/lib/services/drafts";
import { createRun, executeRun } from "@/lib/services/research";
import { setupSteps } from "@/lib/services/setup";
import { signOff, stripSignOff, withSignOff } from "@/lib/signature";
import { SAMPLE_BUSINESSES } from "@/lib/google/sample-businesses";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});

const ananya = { name: "Ananya Rao", signature: "Ananya Rao\nCorporate Partnerships, Portea Medical" };

describe("sign offs come from the sender's own name and signature", () => {
  it("strips a sign off the model wrote anyway, including the company name", () => {
    expect(stripSignOff("Hi Nidhin,\n\nWould a call help?\n\nBest regards,\nPortea", ananya, "Portea")).toBe("Hi Nidhin,\n\nWould a call help?");
    expect(stripSignOff("Hi Nidhin,\n\nWould a call help?\n\nThanks,\nAnanya", ananya)).toBe("Hi Nidhin,\n\nWould a call help?");
    expect(stripSignOff("Open to a short call? — Portea", ananya, "Portea")).toBe("Open to a short call?");
    expect(stripSignOff("Open to a short call? - Ananya", ananya)).toBe("Open to a short call?");
    // Ordinary last lines stay.
    expect(stripSignOff("Hi Nidhin,\n\nWould a 15 minute call next week help?", ananya)).toBe("Hi Nidhin,\n\nWould a 15 minute call next week help?");
  });

  it("uses the full signature on email and the first name on LinkedIn", () => {
    expect(signOff("email", ananya)).toBe(ananya.signature);
    expect(signOff("linkedin", ananya)).toBe("Ananya");
    expect(signOff("email", { name: "Kabir Mehta", signature: null })).toBe("Kabir");
    expect(signOff("email", { name: null, signature: null })).toBeNull();
    expect(withSignOff("email", "Hi,\n\nA call?\n\nBest,\nPortea", ananya, "Portea")).toBe(`Hi,\n\nA call?\n\n${ananya.signature}`);
    expect(withSignOff("linkedin", "A call?", ananya)).toBe("A call? - Ananya");
  });

  it("every draft ends with the user's signature, never the company name", async () => {
    const { user, google } = await userWithIcp(db, "founder@acme.test");
    await db.update(s.users).set({ name: "Priya Shah", signature: "Priya Shah\nFounder, Acme" }).where(eq(s.users.id, user.id));
    const deps = { google, checkUrl: fixtureCheckUrl };
    const run = await createRun(db, user.id);
    await executeRun(db, run.id, deps);
    await draftLeads(db, user.id, await requestDrafts(db, user.id), deps);
    const msgs = await db.select().from(s.messages).where(eq(s.messages.userId, user.id));
    expect(msgs.length).toBeGreaterThan(0);
    for (const m of msgs) {
      if (m.channel === "email") expect(m.generatedText.endsWith("\n\nPriya Shah\nFounder, Acme")).toBe(true);
      else expect(m.generatedText.endsWith(" - Priya")).toBe(true);
    }
  });

  it("the sample accounts get a person's name, and onboarding asks for a name until one is set", async () => {
    const google = fixtureGoogle();
    expect(await google.getProfileName("fixture-access:portea@acme.test")).toEqual({
      name: SAMPLE_BUSINESSES.portea.sender.name,
      signature: SAMPLE_BUSINESSES.portea.sender.signature,
    });
    expect((await google.getProfileName("fixture-access:coaching@acme.test")).name).toBe("Kabir Mehta");
    expect((await google.getProfileName("fixture-access:founder@acme.test")).name).toBeNull();

    const [u] = await db.insert(s.users).values({ email: "new@acme.test" }).returning();
    const step = async () => (await setupSteps(db, u!.id)).find((x) => x.key === "sender")!;
    expect((await step()).done).toBe(false);
    expect((await step()).href).toBe("/settings#sender");
    await db.update(s.users).set({ name: "New Person" }).where(eq(s.users.id, u!.id));
    expect((await step()).done).toBe(true);
  });
});

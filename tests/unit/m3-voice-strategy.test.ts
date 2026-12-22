import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { discoverClients } from "@/lib/services/discovery";
import { DEFAULT_STEPS, getStrategy, getStrategyOrDefault, saveStrategy } from "@/lib/services/strategy";
import { VOICE_MIN, findVoiceCandidates, getVoiceProfile, learnVoice, saveHook, saveVoiceNotes } from "@/lib/services/voice";
import { connectedUser, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});

describe("M3 acceptance: voice (V1 to V3)", () => {
  it("with 12 replied outreach emails in the fixture, shows 10", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await discoverClients(db, user.id, google); // client threads are not outreach
    const found = await findVoiceCandidates(db, user.id, google);
    expect(found).toHaveLength(10);
    expect(found.map((c) => c.to)).not.toContain("ceo@silentco.com"); // no reply
    expect(found.every((c) => c.body.length > 0 && c.replyHours > 0)).toBe(true);
    // Nothing stored until the user keeps examples.
    expect(await getVoiceProfile(db, user.id)).toBeUndefined();
  });

  it("with 3 replied outreach emails, asks for pasted examples", async () => {
    const { user, google } = await connectedUser(db, "few@acme.test");
    await discoverClients(db, user.id, google);
    const found = await findVoiceCandidates(db, user.id, google);
    expect(found).toHaveLength(3);
    expect(found.length).toBeLessThan(VOICE_MIN);
  });

  it("stores only the examples the user kept, plus pasted ones, with structured notes", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    const found = await findVoiceCandidates(db, user.id, google);
    const keep = found.slice(0, 7).map((c) => c.gmailMessageId);
    const profile = await learnVoice(db, user.id, google, {
      gmailMessageIds: keep,
      pasted: [{ body: "Hi Sam, quick idea for your offsite." }],
    });
    expect(profile.mode).toBe("learned");
    expect(profile.examples).toHaveLength(8);
    expect(profile.examples.filter((e) => e.source === "gmail").map((e) => e.gmailMessageId)).toEqual(keep);
    expect(profile.notes).toMatchObject({ opening: expect.any(String), avoid: expect.any(Array) });

    await saveVoiceNotes(db, user.id, { ...profile.notes!, tone: "Warm, plain English" });
    expect((await getVoiceProfile(db, user.id))!.notes!.tone).toBe("Warm, plain English");
  });

  it("refuses a Gmail ID that is not the user's own sent mail", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    const box = (await import("@/lib/google/fixture")).fixtureMailbox("founder@acme.test");
    const inbound = box.messages.find((m) => !m.from.includes("founder@acme.test"))!;
    await expect(learnVoice(db, user.id, google, { gmailMessageIds: [inbound.id] })).rejects.toThrow(/at least one/);
  });

  it("option B saves a hook idea (V2)", async () => {
    const { user } = await connectedUser(db, "few@acme.test");
    const p = await saveHook(db, user.id, "Open with a 3 question quiz about the lead's organisation.");
    expect(p).toMatchObject({ mode: "hook", hookText: expect.stringContaining("quiz") });
    const ev = await db.select().from(s.events).where(eq(s.events.type, "voice_saved"));
    expect(ev).toHaveLength(1);
  });
});

describe("M3 acceptance: follow up strategy (V4)", () => {
  it("defaults are 3, 7 and 14 days", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    const d = await getStrategyOrDefault(db, user.id);
    expect(d.map((x) => x.delayDays)).toEqual([3, 7, 14]);
  });

  it("a strategy with 3 steps saves and reloads", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    const custom = DEFAULT_STEPS.map((x, i) => ({ ...x, delayDays: [2, 5, 10][i]!, purpose: `${x.purpose} (custom)` }));
    await saveStrategy(db, user.id, custom);
    const again = await getStrategy(db, user.id);
    expect(again.map((r) => [r.stepNumber, r.delayDays, r.purpose])).toEqual(custom.map((c) => [c.stepNumber, c.delayDays, c.purpose]));
    await saveStrategy(db, user.id, DEFAULT_STEPS);
    expect(await getStrategy(db, user.id)).toHaveLength(3);
  });

  it("rejects strategies without exactly steps 1 to 3", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    await expect(saveStrategy(db, user.id, DEFAULT_STEPS.slice(0, 2))).rejects.toThrow();
    await expect(saveStrategy(db, user.id, DEFAULT_STEPS.map((x) => ({ ...x, delayDays: 0 })))).rejects.toThrow();
    // Days count from the first email, so they must go up.
    await expect(saveStrategy(db, user.id, DEFAULT_STEPS.map((x, i) => ({ ...x, delayDays: [3, 7, 5][i]! })))).rejects.toThrow(/later than the one before/);
  });
});

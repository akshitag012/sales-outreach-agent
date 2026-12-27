import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { draftLeadMessages } from "@/lib/services/drafts";
import { getVoiceProfile, saveHook, saveVoiceNotes } from "@/lib/services/voice";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { BASELINE_VOICE, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});

async function voiceUsed(userId: string) {
  const [lead] = await db
    .insert(s.leads)
    .values({ userId, company: "Helio Health", domain: "helio-health.test", stakeholderName: "Anika Rao", linkedinUrl: "https://www.linkedin.com/in/a", reason: "Helio Health raised a Series B." })
    .returning();
  await draftLeadMessages(db, userId, lead!.id, { google: fixtureGoogle() });
  const req = fixtureLog().filter((r) => r.step === "draft_writer").at(-1)!;
  expect(req.system).toContain(VOICE_FOUNDATION);
  return readInput<DraftWriterVars>(req.user).voice;
}

describe("Baseline voice (V5)", () => {
  it("drafts use the baseline voice before the user sets one up", async () => {
    const { user } = await userWithIcp(db);
    expect(await getVoiceProfile(db, user.id)).toBeUndefined();
    expect(await voiceUsed(user.id)).toEqual({ notes: BASELINE_VOICE, examples: [], hookText: null });
  });

  it("the user's edit of the baseline voice is saved, used, and kept when they add a hook", async () => {
    const { user } = await userWithIcp(db);
    const mine = { ...BASELINE_VOICE, tone: "Dry and brief", offer: "I run two hour AI workshops." };
    await saveVoiceNotes(db, user.id, mine);
    expect(await getVoiceProfile(db, user.id)).toMatchObject({ mode: "starter", notes: mine });
    expect((await voiceUsed(user.id)).notes).toEqual(mine);
    await saveHook(db, user.id, "Open with a three question quiz");
    await db.delete(s.leads).where(eq(s.leads.userId, user.id));
    expect(await voiceUsed(user.id)).toEqual({ notes: mine, examples: [], hookText: "Open with a three question quiz" });
  });

  it("leaves a guessed offer out of drafts until the user confirms it", async () => {
    const { user } = await userWithIcp(db);
    const guess = { ...BASELINE_VOICE, offer: "I run two hour AI workshops.", proof: "Guest lecturer.", unconfirmed: ["offer" as const] };
    await saveVoiceNotes(db, user.id, guess);
    const before = (await voiceUsed(user.id)).notes;
    expect(before).toEqual({ ...BASELINE_VOICE, proof: "Guest lecturer." });
    expect(JSON.stringify(before)).not.toContain("two hour");
    await db.delete(s.leads).where(eq(s.leads.userId, user.id));
    await saveVoiceNotes(db, user.id, { ...guess, unconfirmed: [] });
    expect((await voiceUsed(user.id)).notes.offer).toBe("I run two hour AI workshops.");
  });
});

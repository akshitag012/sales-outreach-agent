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
import { STARTER_VOICE, VOICE_FOUNDATION } from "@/prompts/voice-foundation";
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

describe("Starting voice (V5)", () => {
  it("drafts use the starter voice before the user sets one up", async () => {
    const { user } = await userWithIcp(db);
    expect(await getVoiceProfile(db, user.id)).toBeUndefined();
    expect(await voiceUsed(user.id)).toEqual({ notes: STARTER_VOICE, examples: [], hookText: null });
  });

  it("the user's edit of the starter voice is saved, used, and kept when they add a hook", async () => {
    const { user } = await userWithIcp(db);
    const mine = { ...STARTER_VOICE, tone: "Dry and brief", offer: "I run two hour AI workshops." };
    await saveVoiceNotes(db, user.id, mine);
    expect(await getVoiceProfile(db, user.id)).toMatchObject({ mode: "starter", notes: mine });
    expect((await voiceUsed(user.id)).notes).toEqual(mine);
    await saveHook(db, user.id, "Open with a three question quiz");
    await db.delete(s.leads).where(eq(s.leads.userId, user.id));
    expect(await voiceUsed(user.id)).toEqual({ notes: mine, examples: [], hookText: "Open with a three question quiz" });
  });
});

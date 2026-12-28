import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { extractJson, readInput } from "@/lib/llm";
import { fixtureLog, fixtureTransport } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { wholeAsk } from "@/lib/closing-line";
import { draftLeadMessages } from "@/lib/services/drafts";
import { LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { confirmedNotes, currentNotes, getVoiceProfile, saveHook, saveVoiceNotes } from "@/lib/services/voice";
import { voiceProblems } from "@/lib/voice-lint";
import { draftWriterPrompt, type DraftWriterVars } from "@/prompts/draft-writer";
import { followUpWriterPrompt } from "@/prompts/follow-up-writer";
import { qualityCheckPrompt } from "@/prompts/quality-check";
import { BASELINE_VOICE, BASELINE_VOICE_VERSION, DISCOVERY_ASK, DISCOVERY_ASK_SHORT, PAST_DEFAULTS, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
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

/** The earlier baselines, as they were copied into users' rows. */
const V0 = {
  opening: "Hi and their first name, then straight to what happened at their company. No introduction and no compliment first.",
  length: "Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences.",
  tone: "Like a message to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words.",
  ask: "One easy question they can answer in a line, such as whether 20 minutes next week would be useful.",
  avoid: ["I hope this finds you well", "I came across your profile", "I wanted to reach out", "Congratulations on your impressive growth", "Leverage, unlock, streamline, seamless, transform, empower"],
};
const V1 = {
  opening: V0.opening,
  length: "Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences. Follow ups shorter than the first message.",
  tone: "Like a note to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words. Real numbers and real names over adjectives.",
  ask: V0.ask,
  avoid: ["I hope this finds you well", "I came across your profile", "I wanted to reach out", "Just checking in", "Congratulations on your impressive growth", "Leverage, unlock, streamline, seamless, transform, empower"],
};

const V2 = { ...V1, ask: 'One invitation at the end, written as a statement: "Would love to do a 20 minute discovery call to understand where you are and find ways to work together."' };

describe("The baseline ask", () => {
  it("is the owner's sentence, in the notes, the rules and the quality check, and passes the baseline checks", () => {
    expect(DISCOVERY_ASK).toBe("I'd love to spend 20 mins with you learning about your journey and seeing how we can help.");
    expect(BASELINE_VOICE.ask).toContain(DISCOVERY_ASK);
    expect(VOICE_FOUNDATION).toContain(DISCOVERY_ASK);
    expect(VOICE_FOUNDATION).toContain(DISCOVERY_ASK_SHORT);
    expect(qualityCheckPrompt.system).toContain(DISCOVERY_ASK);
    expect(voiceProblems(null, DISCOVERY_ASK, BASELINE_VOICE.avoid)).toEqual([]);
    expect(voiceProblems(null, DISCOVERY_ASK_SHORT, BASELINE_VOICE.avoid)).toEqual([]);
  });

  it("the prompt versions record which baseline wrote a draft", () => {
    expect(BASELINE_VOICE_VERSION).toBe("baseline-v3");
    expect(draftWriterPrompt.version).toContain(BASELINE_VOICE_VERSION);
    expect(followUpWriterPrompt.version).toContain(BASELINE_VOICE_VERSION);
  });
});

describe("Stored copies of an earlier baseline", () => {
  it("every past default becomes today's", () => {
    expect(confirmedNotes(V0)).toEqual(BASELINE_VOICE);
    expect(confirmedNotes(V1)).toEqual(BASELINE_VOICE);
    expect(confirmedNotes(V2)).toEqual(BASELINE_VOICE);
    expect(confirmedNotes(BASELINE_VOICE)).toEqual(BASELINE_VOICE);
    // Today's own text is never listed as a past default.
    for (const [field, old] of Object.entries(PAST_DEFAULTS)) expect(old).not.toContainEqual(BASELINE_VOICE[field as keyof typeof PAST_DEFAULTS]);
  });

  it("only fields that match word for word change, and what the user wrote stays", () => {
    const mine = { ...V1, tone: "Dry and brief", offer: "I run two hour AI workshops.", proof: "Guest lecturer.", unconfirmed: ["proof" as const] };
    expect(currentNotes(mine)).toEqual({ ...mine, ask: BASELINE_VOICE.ask });
    expect(confirmedNotes(mine)).toEqual({ ...BASELINE_VOICE, tone: "Dry and brief", offer: "I run two hour AI workshops." });
    const own = { ...V1, ask: `${V1.ask} Or a coffee.`, avoid: [...V1.avoid, "Synergy"] };
    expect(currentNotes(own)).toEqual(own);
  });

  it("the draft writer gets today's ask when the quick setup stored the old one", async () => {
    const { user } = await userWithIcp(db);
    await saveVoiceNotes(db, user.id, { ...V1, offer: "I run two hour AI workshops." });
    const used = (await voiceUsed(user.id)).notes;
    expect(used).toEqual({ ...BASELINE_VOICE, offer: "I run two hour AI workshops." });
    const [msg] = await db.select().from(s.messages).where(eq(s.messages.userId, user.id));
    expect(msg!.generatedText).toContain(DISCOVERY_ASK);
  });

  it("a LinkedIn note gets the whole closing line when it fits, and the short form when it does not", () => {
    const note = (news: string) => `Hi Devika, ${news} ${DISCOVERY_ASK_SHORT} - Sam`;
    expect(wholeAsk(note("saw Solstice is opening three hotels."))).toBe(`Hi Devika, saw Solstice is opening three hotels. ${DISCOVERY_ASK} - Sam`);
    const long = note(`saw Solstice is opening three hotels. ${"We train duty managers on site. ".repeat(5)}`);
    expect(long.length).toBeLessThan(LINKEDIN_MAX_CHARS);
    expect(wholeAsk(long)).toBe(long);
    expect(wholeAsk("Hi Devika, one more idea.")).toBe("Hi Devika, one more idea.");
  });
});

describe("The sender's similar work in the drafts", () => {
  const vars = (similarWork: DraftWriterVars["similarWork"]): DraftWriterVars => ({
    today: "2026-12-28", channel: "email", stepNumber: 0, sender: { name: "Asha", email: "asha@sender.test" },
    lead: { company: "Acme Burgers", website: null, stakeholderName: "Rohan Mehta", title: "HR Head", subPersona: null, reason: "Acme Burgers is opening 40 stores.", reasonGuess: null, reasonUrl: null, reasonDate: null, about: [] },
    personaCaresAbout: null, whatWeSell: [], evidence: [], voice: { notes: BASELINE_VOICE, examples: [], hookText: null }, priorContact: [], feedbackNotes: [], fixFromLastAttempt: [], similarWork,
  });
  const write = async (v: DraftWriterVars) => {
    const res = await fixtureTransport.complete({ step: "draft_writer", model: "m", system: "", user: draftWriterPrompt.user(v), maxTokens: 100 });
    return (extractJson(res.text) as { body: string }).body;
  };

  it("the sample writer names a client only when a name is given, and says nothing without one", async () => {
    const work = { what: "Quick service restaurant chain", relation: "current" as const, work: "Manager training", name: null };
    expect(await write(vars(work))).toContain("We do this now for a quick service restaurant chain.");
    expect(await write(vars({ ...work, relation: "past", name: "Copper Kettle" }))).toContain("We have done this for Copper Kettle.");
    expect(await write(vars(null))).not.toMatch(/We (do this now|have done this)/);
  });

  it("both writers and the quality check are told how to use it", () => {
    for (const p of [draftWriterPrompt.system, followUpWriterPrompt.system, qualityCheckPrompt.system]) expect(p).toContain("similarWork.name");
  });
});

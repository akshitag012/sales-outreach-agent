import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { draftLeadMessages } from "@/lib/services/drafts";
import { voiceProblems } from "@/lib/voice-lint";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { BANNED_WORDS, BASELINE_VOICE, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
import { testDb, userWithIcp } from "../helpers";

const clean = "Hi Anika,\n\nI read that Helio Health raised a Series B to open 12 clinics. I'd guess hiring nurses fast is the hard part.\n\nWe place trained nurses within 10 days.\n\nWould 20 minutes next week help?";

describe("Baseline voice checks in code", () => {
  it("passes a plain draft", () => {
    expect(voiceProblems("Nurses for Helio's 12 new clinics", clean)).toEqual([]);
  });

  it("flags banned words, whole words only, in any case", () => {
    expect(voiceProblems(null, "We help you Leverage your team.")[0]).toContain('"leverage"');
    expect(voiceProblems(null, "I hope this finds you well. We place nurses.")[0]).toContain("i hope this finds you well");
    expect(voiceProblems(null, "Our transformation work and robustness tests.")).toEqual([]);
  });

  it("flags dashes, exclamation marks, emojis, bullets and bold, but not hyphenated words", () => {
    expect(voiceProblems(null, "We place nurses — fast.")).toContainEqual(expect.stringContaining("dashes"));
    expect(voiceProblems(null, "We place nurses - fast.")).toContainEqual(expect.stringContaining("dashes"));
    expect(voiceProblems(null, "A two-hour session for 12 people.")).toEqual([]);
    expect(voiceProblems(null, "Great news!")).toContainEqual(expect.stringContaining("exclamation"));
    expect(voiceProblems(null, "Great news \u{1F680}")).toContainEqual(expect.stringContaining("emojis"));
    expect(voiceProblems(null, "We offer:\n- nurses\n- physios")).toContainEqual(expect.stringContaining("bullet"));
  });

  it("flags clear 'not X but Y' contrasts but not ordinary uses of not", () => {
    expect(voiceProblems(null, "It's not a staffing gap, it's a routing problem.")).toContainEqual(expect.stringContaining("contrast"));
    expect(voiceProblems(null, "This is not just training, but a habit.")).toContainEqual(expect.stringContaining("contrast"));
    expect(voiceProblems(null, "I'm not sure this fits, but would a short call help?")).toEqual([]);
  });

  it("allows one question and no question in the subject", () => {
    expect(voiceProblems(null, "Is this useful? Could we talk?")).toContainEqual(expect.stringContaining("one question"));
    expect(voiceProblems("Quick question?", "Would a call help?")).toContainEqual(expect.stringContaining("subject"));
    // A quiz hook is the user's own instruction and wins over the baseline.
    expect(voiceProblems(null, "1. Which city? 2. How many people? 3. Which year? Want the full quiz?", [], { hook: true })).toEqual([]);
  });

  it("adds the user's own avoid list, including comma separated words", () => {
    expect(voiceProblems(null, "A synergistic plan.", ["synergistic, holistic"])[0]).toContain('"synergistic"');
    expect(voiceProblems(null, "Let me tell you about us at length.", ["Long introductions about us"])).toEqual([]);
  });

  it("the writer prompt lists every banned word", () => {
    for (const w of BANNED_WORDS) expect(VOICE_FOUNDATION).toContain(w);
  });
});

describe("Drafts that break the baseline are rewritten", () => {
  let db: Db;
  beforeEach(async () => {
    db = await testDb();
    resetFixtureMailboxes();
    fixtureLog().length = 0;
  });
  afterEach(() => setFixtureHandler("draft_writer", undefined));

  it("sends the problems back to the writer and keeps the clean second draft", async () => {
    const { user } = await userWithIcp(db);
    setFixtureHandler("draft_writer", (req) => {
      const v = readInput<DraftWriterVars>(req.user);
      const body = v.fixFromLastAttempt.length ? clean : "Hi Anika,\n\nWe can unlock seamless care for Helio Health! Interested?";
      return { json: { subject: v.channel === "email" ? "Nurses for Helio's new clinics" : null, body } };
    });
    const [lead] = await db
      .insert(s.leads)
      .values({ userId: user.id, company: "Helio Health", domain: "helio-health.test", stakeholderName: "Anika Rao", email: "anika@helio-health.test", reason: "Helio Health raised a Series B to open 12 clinics." })
      .returning();
    await draftLeadMessages(db, user.id, lead!.id, { google: fixtureGoogle() });
    const calls = fixtureLog().filter((r) => r.step === "draft_writer").map((r) => readInput<DraftWriterVars>(r.user));
    expect(calls).toHaveLength(2);
    expect(calls[0]!.voice.notes).toEqual(BASELINE_VOICE);
    expect(calls[1]!.fixFromLastAttempt.join(" ")).toMatch(/unlock.*seamless|seamless.*unlock/);
    expect(calls[1]!.fixFromLastAttempt.join(" ")).toContain("exclamation");
    const msgs = await db.select().from(s.messages);
    expect(msgs[0]!.generatedText).toContain("We place trained nurses within 10 days.");
    expect(msgs[0]!.status).toBe("drafted");
  });
});

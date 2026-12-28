import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { draftLeadMessages } from "@/lib/services/drafts";
import { stockAsk, voiceProblems } from "@/lib/voice-lint";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { BANNED_WORDS, BASELINE_VOICE, DISCOVERY_ASK, DISCOVERY_ASK_SHORT, STOCK_ASKS, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
import { testDb, userWithIcp } from "../helpers";

const clean = "Hi Anika,\n\nI read that Helio Health raised a Series B to open 12 clinics. I'd guess hiring nurses fast is the hard part.\n\nWe place trained nurses within 10 days.\n\nWould love to do a 20 minute discovery call to understand where you are with the new clinics and find ways to work together.";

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
    // One in the company's own name is part of the name.
    const named = { company: "Zing! Noodles" };
    expect(voiceProblems("Zing! Noodles in Pune", "Saw Zing! Noodles is opening in Pune. Zing! has 40 outlets.", [], named)).toEqual([]);
    expect(voiceProblems(null, "Saw Zing! Noodles is opening in Pune!", [], named)).toContainEqual(expect.stringContaining("exclamation"));
    expect(voiceProblems(null, "Great news \u{1F680}")).toContainEqual(expect.stringContaining("emojis"));
    expect(voiceProblems(null, "We offer:\n- nurses\n- physios")).toContainEqual(expect.stringContaining("bullet"));
  });

  it("flags clear 'not X but Y' contrasts but not ordinary uses of not", () => {
    expect(voiceProblems(null, "It's not a staffing gap, it's a routing problem.")).toContainEqual(expect.stringContaining("contrast"));
    expect(voiceProblems(null, "This is not just training, but a habit.")).toContainEqual(expect.stringContaining("contrast"));
    expect(voiceProblems(null, "I'm not sure this fits, but the outline may still help.")).toEqual([]);
  });

  it("allows one question and no question in the subject", () => {
    expect(voiceProblems(null, "Is this useful? Could we talk?")).toContainEqual(expect.stringContaining("one question"));
    expect(voiceProblems("Quick question?", "We place nurses.")).toContainEqual(expect.stringContaining("subject"));
    // A quiz hook is the user's own instruction and wins over the baseline.
    expect(voiceProblems(null, "1. Which city? 2. How many people? 3. Which year? Want the full quiz?", [], { hook: true })).toEqual([]);
  });

  it("adds the user's own avoid list, including comma separated words", () => {
    expect(voiceProblems(null, "A synergistic plan.", ["synergistic, holistic"])[0]).toContain('"synergistic"');
    expect(voiceProblems(null, "Let me tell you about us at length.", ["Long introductions about us"])).toEqual([]);
  });

  it("the writer prompt lists every banned word and stock closing line", () => {
    for (const w of [...BANNED_WORDS, ...STOCK_ASKS]) expect(VOICE_FOUNDATION).toContain(w);
  });

  it("flags a client called the reader's competitor", () => {
    for (const t of ["We do this now for one of your competitors.", "We work with your biggest rival.", "This is a programme for a competitor of yours."]) {
      expect(voiceProblems(null, t)).toContainEqual(expect.stringContaining("competitor"));
    }
    expect(voiceProblems(null, "We help teams with your competitor research.")).toEqual([]);
  });
});

describe("Stock closing lines", () => {
  const STOCK = [
    ...STOCK_ASKS,
    "Would 20 minutes be useful?",
    "Would 20 minutes next week help?",
    "Would 20 minutes next week make sense?",
    "Would 20 minutes on Tuesday or Wednesday work?",
    "Would 20 mins next week be useful to talk through?",
    "Would 20 minutes next week to talk through the rollout be useful?",
    "Would a 20-minute call next week be useful?",
    "Would 15–20 minutes be worthwhile?",
    "Would a quick, 15 minute chat be of interest?",
    "Would half an hour next week suit you?",
    "Does a short call next week make sense?",
    "Let me know if a short call would be useful.",
    "Worth a 15 minute call next week?",
    "Worth 20 minutes before you finalise the plan?",
    "Is it worth having a short conversation?",
    "Are you open to a call next week?",
    "Open to a short call to see if it fits?",
    "Would you be open to talking next week?",
    "Are you free for 15 minutes on Thursday?",
    "Any interest in a short call?",
    "Do you have 20 minutes next week?",
    "Do you have time for a call this week?",
    "Could we find 15 minutes to see if it fits your calendar?",
    "Can I grab 20 minutes?",
    "Could you spare half an hour?",
    "Could we set up a short call?",
    "Got 15 minutes this week?",
    "How about 20 minutes next week?",
    "Happy to hop on a call.",
    "A quick call is all it takes.",
    "20 minutes next week?",
    "Short call next week?",
    "Would it make sense to have a short call?",
    "Would it be useful to talk for 20 minutes?",
  ];
  it.each(STOCK)("catches %s", (line) => {
    expect(stockAsk(`We place trained nurses within 10 days.\n\n${line}`)).toBeTruthy();
    expect(voiceProblems(null, `We place trained nurses. ${line}`)).toContainEqual(expect.stringContaining("stock line"));
  });

  const FINE = [
    DISCOVERY_ASK,
    DISCOVERY_ASK_SHORT,
    "I'd love to do a 20 minute discovery call to understand where you are with the new stores and find ways to work together.",
    "I would love to do a 20-minute discovery call to understand where you are and find ways to work together.",
    "The 20 minute call still stands, whenever the opening is behind you.",
    "I'm free for a 20 minute call on Tuesday or Thursday.",
    "Would love to pick this up on a 20 minute call.",
    "If someone else looks after this, could you point me to them?",
    "Would it be easier in January, once the stores are open?",
    "Would it help to see the outline?",
    "The first step is a call with your HR team to make it work for the night shift.",
    "Managers practise for 20 minutes a day, and most of them find it useful.",
    "Each session is a 90 minute workshop for 20 store managers.",
    "You could call the ward and make it work from there.",
    "The plan covers a prep call, a two hour session and a review.",
  ];
  it.each(FINE)("leaves alone %s", (line) => {
    expect(stockAsk(`We place trained nurses within 10 days.\n\n${line}`)).toBeNull();
  });

  it("shows the line it found, so the writer and the reviewer know what to change", () => {
    expect(voiceProblems(null, "We place nurses. Would 20 minutes next week be useful?")).toEqual([
      'Replace the stock line "would 20 minutes next week be useful". Invite them to a call in a plain sentence, as a statement.',
    ]);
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
      const body = v.fixFromLastAttempt.length ? clean : "Hi Anika,\n\nWe can unlock seamless care for Helio Health! Would 20 minutes next week be useful?";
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
    // The app changes the closing line itself, so the writer is not asked to.
    expect(calls[1]!.fixFromLastAttempt.join(" ")).not.toContain("stock line");
    const msgs = await db.select().from(s.messages);
    expect(msgs[0]!.generatedText).toContain("We place trained nurses within 10 days.");
    expect(msgs[0]!.status).toBe("drafted");
  });

  it("a learned note about the stock question does not bring it back: a draft that uses it gets the baseline line", async () => {
    const { user } = await userWithIcp(db);
    await db.insert(s.voiceProfiles).values({ userId: user.id, mode: "learned", notes: { ...BASELINE_VOICE, ask: "Asks whether 20 minutes next week would be useful." } });
    setFixtureHandler("draft_writer", () => ({ json: { subject: "Helio's new clinics", body: "Hi Anika,\n\nI read that Helio Health is opening 12 clinics. Would 20 minutes next week be useful?" } }));
    const [lead] = await db
      .insert(s.leads)
      .values({ userId: user.id, company: "Helio Health", domain: "helio-health.test", stakeholderName: "Anika Rao", email: "anika@helio-health.test", reason: "Helio Health is opening 12 clinics." })
      .returning();
    const [msg] = await draftLeadMessages(db, user.id, lead!.id, { google: fixtureGoogle() });
    const calls = fixtureLog().filter((r) => r.step === "draft_writer").map((r) => readInput<DraftWriterVars>(r.user));
    // The note itself is the user's own and stays as it is.
    expect(calls[0]!.voice.notes.ask).toBe("Asks whether 20 minutes next week would be useful.");
    expect(calls).toHaveLength(1);
    expect(msg!.status).toBe("drafted");
    expect(msg!.generatedText).toContain(`Helio Health is opening 12 clinics. ${DISCOVERY_ASK}`);
  });
});

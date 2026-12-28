import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { RESEARCH_POOL, fixtureLeadJson, fixtureSearchResults } from "@/lib/llm/fixture-handlers";
import { draftLeadMessages } from "@/lib/services/drafts";
import { createRun, prepareRun, researchNextLead } from "@/lib/services/research";
import { correctReason, timingProblems } from "@/lib/timing";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { testDb, userWithIcp } from "../helpers";

// The wording from the 17 December 2026 persona test. The cited page says "Programme Inauguration 11th December 2026".
const TODAY = "2026-12-17";
const QUOTE = "Programme Inauguration 11th December 2026";
const REASON =
  "Northbridge Online's Artificial Intelligence for Managers certificate is running a new cohort (Cohort 05), with registration and programme inauguration both set for 11 December 2026. That is a business school AI cohort starting now, so a hands-on AI session for participants is timely.";
const DRAFT = "Hi Ravi, I saw Cohort 05 of AI for Managers has its inauguration on 11 December. I'd guess the hard part is getting participants to use AI the same week. Want to see what we build? - Sam";
const FIXED = "Hi Ravi, I saw Cohort 05 of AI for Managers had its inauguration on 11 December. I'd guess the hard part is getting participants to use AI at work. Want to see what we build at Northbridge Online?";

describe("Past events written as still to come", () => {
  it("catches the Northbridge Online draft and reason", () => {
    expect(timingProblems(DRAFT, TODAY)).toEqual([expect.stringContaining("11 December 2026 as still to come, but that was 6 days ago")]);
    expect(timingProblems(REASON, TODAY)).toHaveLength(1);
    expect(timingProblems("Your new cohort is starting now.", TODAY, [QUOTE])).toHaveLength(1);
  });

  it("corrects the reason, and leaves its own result alone", () => {
    const fixed = correctReason(REASON, TODAY, [QUOTE]);
    expect(fixed).not.toContain("starting now");
    expect(fixed).toMatch(/Note: 11 December 2026 has passed\.$/);
    expect(correctReason(fixed, TODAY, [QUOTE])).toBe(fixed);
  });

  it("accepts the same words before and on the day", () => {
    for (const day of ["2026-12-10", "2026-12-11"]) {
      expect(timingProblems(DRAFT, day)).toEqual([]);
      expect(correctReason(REASON, day, [QUOTE])).toBe(REASON);
    }
  });

  it.each([
    FIXED,
    "The inauguration was set for 11 December 2026.",
    "Admissions opened on 14 December 2026 for a programme starting 7 February 2027.",
    "Slice closed a $100 million round, announced on 8 December 2026, that it plans to use for AI-native banking.",
    "Atomberg pulled in Rs 596 crore on 10 December 2026, days before its IPO opened, so the workforce is about to expand.",
    "I read that Creme Castle raised its Series A on 15 December and will open stores in Delhi.",
    "The store opens on 5 January.",
    "Pepper Lane said on 9 December it will open 45 stores by June 2027.",
  ])("leaves correct wording alone: %s", (text) => {
    expect(timingProblems(text, TODAY)).toEqual([]);
  });

  it.each(["The cohort starts on December 11, 2026.", "The summit takes place 2026-12-11.", "Your event on 11 Dec is coming up."])("reads other date formats: %s", (text) => {
    expect(timingProblems(text, TODAY)).toHaveLength(1);
  });

  it("does not call an event past when a later date is still ahead", () => {
    expect(timingProblems("Your next cohort is starting soon.", TODAY, [QUOTE, "Cohort 06 starts 5 January 2027"])).toEqual([]);
  });
});

describe("Past events in research and drafting", () => {
  let db: Db;
  const now = () => new Date("2026-12-17T09:53:00Z");
  beforeEach(async () => {
    db = await testDb();
    resetFixtureMailboxes();
    fixtureLog().length = 0;
  });
  afterEach(() => {
    setFixtureHandler("lead_research", undefined);
    setFixtureHandler("draft_writer", undefined);
    setFixtureHandler("quality_check", undefined);
  });

  it("stores a corrected reason when the model calls a past event current", async () => {
    const { user, google } = await userWithIcp(db);
    const p = RESEARCH_POOL.find((x) => x.company === "Helio Health")!;
    setFixtureHandler("lead_research", () => {
      const lead = fixtureLeadJson(p, TODAY);
      return { json: { ...lead, reason: REASON, evidence: lead.evidence.map((e) => ({ ...e, quote: e.kind === "reason" ? QUOTE : e.quote })) }, webSearches: 2, searchResults: fixtureSearchResults(p) };
    });
    const run = await createRun(db, user.id);
    const deps = { google, checkUrl: fixtureCheckUrl, now };
    await prepareRun(db, run.id, deps);
    await researchNextLead(db, run.id, deps);
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.runId, run.id));
    expect(lead!.reason).not.toContain("starting now");
    expect(lead!.reason).toContain("11 December 2026 has passed");
  });

  async function draftWith(bodies: string[]) {
    const { user } = await userWithIcp(db);
    // A reason stored before the fix, or before the date passed.
    const [lead] = await db
      .insert(s.leads)
      .values({ userId: user.id, company: "Northbridge Online", domain: "northbridge.test", stakeholderName: "Ravi Menon", linkedinUrl: "https://www.linkedin.com/in/a", reason: REASON })
      .returning();
    await db.insert(s.evidence).values({ userId: user.id, leadId: lead!.id, url: "https://northbridge.test/ai", quote: QUOTE, kind: "reason" });
    let n = 0;
    setFixtureHandler("draft_writer", () => ({ json: { subject: null, body: bodies[Math.min(n++, bodies.length - 1)] } }));
    // The model check passed this draft in the live run, so the app's own check must hold without it.
    setFixtureHandler("quality_check", () => ({ json: { pass: true, reasons: [] } }));
    const [msg] = await draftLeadMessages(db, user.id, lead!.id, { google: fixtureGoogle(), now });
    return { msg: msg!, prompts: fixtureLog().filter((r) => r.step === "draft_writer").map((r) => readInput<DraftWriterVars>(r.user)) };
  }

  it("sends the draft back with the reason, and keeps the corrected one", async () => {
    const { msg, prompts } = await draftWith([DRAFT, FIXED]);
    expect(prompts[0]!.today).toBe(TODAY);
    expect(prompts[0]!.lead.reason).not.toContain("starting now");
    expect(prompts[1]!.fixFromLastAttempt.join(" ")).toContain("6 days ago");
    expect(msg.status).toBe("drafted");
    expect(msg.generatedText).toContain("had its inauguration");
  });

  it("flags the draft for the user when the rewrite still has it wrong", async () => {
    const { msg } = await draftWith([DRAFT]);
    expect(msg.status).toBe("flagged");
    expect(msg.quality!.reasons.join(" ")).toContain("11 December 2026 as still to come");
  });
});

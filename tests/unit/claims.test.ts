import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { reasonOf, splitClaims } from "@/lib/claims";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { RESEARCH_POOL, fixtureLeadJson, fixtureSearchResults } from "@/lib/llm/fixture-handlers";
import { draftLeadMessages } from "@/lib/services/drafts";
import { leadsCsv } from "@/lib/services/export";
import { createRun, prepareRun, researchNextLead } from "@/lib/services/research";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import type { QualityCheckVars } from "@/prompts/quality-check";
import { testDb, userWithIcp } from "../helpers";

describe("Splitting a reported fact from a conclusion", () => {
  it.each([
    ["Acme raised a Series B on 3 December, so it likely needs onboarding help.", "Acme raised a Series B on 3 December.", "It likely needs onboarding help."],
    ["Acme opened a Pune office, which suggests a hiring push.", "Acme opened a Pune office.", "This suggests a hiring push."],
    ["Acme opened a Pune office, making it a good time to talk.", "Acme opened a Pune office.", "This makes it a good time to talk."],
    ["Acme opened a Pune office. New managers there may need training.", "Acme opened a Pune office.", "New managers there may need training."],
    ["Acme could be a good fit for an offsite.", null, "Acme could be a good fit for an offsite."],
  ])("splits: %s", (text, fact, guess) => {
    expect(splitClaims(text)).toEqual({ fact, guess });
  });

  it.each([
    "Acme raised a Series B in May 2026 and plans to double its team.",
    "Acme said it may open two more offices next year.",
    "According to the filing, staff numbers could reach 900.",
    "Acme won an award, so far its third this year.",
    "Acme is hiring 300 people this quarter.",
  ])("leaves reported wording alone: %s", (text) => {
    expect(splitClaims(text)).toEqual({ fact: text, guess: null });
  });

  it("splits leads stored before the two were kept apart, and trusts the ones stored since", () => {
    expect(reasonOf({ reason: "Acme moved to Pune, so it likely needs help.", reasonGuess: null }).guess).toBe("It likely needs help.");
    expect(reasonOf({ reason: "Growth may slow.", reasonGuess: "They need help." })).toEqual({ fact: "Growth may slow.", guess: "They need help." });
  });
});

describe("Sourced and inferred claims in research and drafting", () => {
  let db: Db;
  const p = RESEARCH_POOL.find((x) => x.company === "Helio Health")!;
  beforeEach(async () => {
    db = await testDb();
    resetFixtureMailboxes();
    fixtureLog().length = 0;
  });
  afterEach(() => {
    for (const step of ["lead_research", "draft_writer", "quality_check"]) setFixtureHandler(step, undefined);
  });

  type LeadJson = ReturnType<typeof fixtureLeadJson>;
  async function research(change: (l: LeadJson) => unknown) {
    const { user, google } = await userWithIcp(db);
    setFixtureHandler("lead_research", (req) => ({ json: change(fixtureLeadJson(p, readInput<{ today: string }>(req.user).today)), webSearches: 2, searchResults: fixtureSearchResults(p) }));
    const run = await createRun(db, user.id);
    const deps = { google, checkUrl: fixtureCheckUrl };
    await prepareRun(db, run.id, deps);
    await researchNextLead(db, run.id, deps);
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.runId, run.id));
    const after = await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) });
    return { user, lead, run: after! };
  }

  it("moves a conclusion mixed into the reason to the guess", async () => {
    const { user, lead } = await research((l) => ({ ...l, reason: "Helio Health raised a Series B, so it likely needs onboarding help.", whyItMatters: null }));
    expect(lead!.reason).toBe("Helio Health raised a Series B.");
    expect(lead!.reasonGuess).toBe("It likely needs onboarding help.");
    const csv = await leadsCsv(db, user.id);
    expect(csv.split("\r\n")[0]).toContain("reason,reason_guess,reason_url");
    expect(csv).toContain("It likely needs onboarding help.");
  });

  it("uses the source's own words when the reason is only a conclusion", async () => {
    const { lead } = await research((l) => ({ ...l, reason: "They would be a good fit for an offsite." }));
    expect(lead!.reason).toBe("Helio Health raised a Series B and plans to double its team.");
    expect(lead!.reasonGuess).toContain("good fit for an offsite");
  });

  it("drops a lead whose reason is a conclusion with nothing quoted", async () => {
    const { lead, run } = await research((l) => ({ ...l, reason: "They would be a good fit for an offsite.", evidence: [] }));
    expect(lead).toBeUndefined();
    expect(run.error).toContain("was a guess");
  });

  it("does not store the model's wording as a quote from the page", async () => {
    const { lead } = await research((l) => ({ ...l, evidence: [] }));
    const rows = await db.select().from(s.evidence).where(eq(s.evidence.leadId, lead!.id));
    expect(rows.find((r) => r.url === lead!.reasonUrl)!.quote).toBeNull();
  });

  it("tells the writer and the quality check which claims are guesses", async () => {
    const { user, lead } = await research((l) => l);
    await draftLeadMessages(db, user.id, lead!.id, { google: fixtureGoogle() });
    const vars = <T,>(step: string) => readInput<T>(fixtureLog().find((r) => r.step === step)!.user);
    expect(vars<DraftWriterVars>("draft_writer").lead).toMatchObject({ reason: lead!.reason, reasonGuess: "New joiners may need a better first week." });
    const check = vars<QualityCheckVars>("quality_check");
    expect(check.lead.reason).toBe(lead!.reason);
    expect(check.guesses).toContain("New joiners may need a better first week.");
    expect(check.evidence.map((e) => e.quote)).not.toContain("New joiners may need a better first week.");
  });
});

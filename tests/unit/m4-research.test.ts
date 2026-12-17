import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { RESEARCH_POOL, fixtureLeadJson, fixtureSearchResults } from "@/lib/llm/fixture-handlers";
import { encrypt } from "@/lib/crypto";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl, liveCheckUrl } from "@/lib/links";
import { CSV_COLUMNS, leadsCsv } from "@/lib/services/export";
import { findLinkedIn } from "@/lib/services/linkedin-lookup";
import { RunLimitError, createRun, executeRun, rejectLead, type ResearchDeps } from "@/lib/services/research";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("lead_research", undefined);
  setFixtureHandler("person_profile", undefined);
  setFixtureHandler("linkedin_lookup", undefined);
});

const deps = (google: ResearchDeps["google"]): ResearchDeps => ({ google, checkUrl: fixtureCheckUrl });
const pool = (company: string) => RESEARCH_POOL.find((p) => p.company === company)!;

async function runFor(userId: string, google: ResearchDeps["google"]) {
  const run = await createRun(db, userId);
  await executeRun(db, run.id, deps(google));
  const after = (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!;
  const rows = await db.select().from(s.leads).where(eq(s.leads.runId, run.id));
  return { run: after, rows };
}

describe("M4 acceptance: research run (R1 to R7)", () => {
  it("returns 10 leads, each with a reason link and sources, and records the ICP version", async () => {
    const { user, google, icp } = await userWithIcp(db);
    const { run, rows } = await runFor(user.id, google);
    expect(run.status).toBe("completed");
    expect(run.icpVersionId).toBe(icp.id);
    expect(rows).toHaveLength(10);
    for (const l of rows) {
      expect(l.reasonUrl).toMatch(/^https:\/\//);
      expect(await fixtureCheckUrl(l.reasonUrl!)).toBe(true);
      expect(l.stakeholderName && l.title && l.subPersona && l.fitScore).toBeTruthy();
      const ev = await db.select().from(s.evidence).where(eq(s.evidence.leadId, l.id));
      expect(ev.some((e) => e.kind === "reason" && e.url === l.reasonUrl)).toBe(true);
    }
    const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.runId, run.id));
    // R5: every stored lead has a LinkedIn profile; leads without one are dropped before the About call is paid for.
    expect(rows.every((l) => /linkedin\.com\/in\//.test(l.linkedinUrl ?? ""))).toBe(true);
    expect(rows.map((l) => l.company)).not.toContain("KiteKart");
    const attempts = calls.filter((c) => c.step === "lead_research").length;
    expect(attempts).toBe(run.attempts);
    expect(attempts).toBeGreaterThan(10);
    expect(calls.filter((c) => c.step === "linkedin_lookup")).toHaveLength(attempts);
    expect(calls.filter((c) => c.step === "person_profile")).toHaveLength(10);
    expect(run.costUsd).toBeCloseTo(calls.reduce((a, c) => a + c.costUsd, 0), 4);
    const done = await db.select().from(s.events).where(eq(s.events.type, "run_completed"));
    expect(done).toHaveLength(1);
  });

  it("no lead duplicates an excluded company: clients, emailed domains or earlier leads (R3)", async () => {
    const { user, google } = await userWithIcp(db);
    const bad = [
      { company: "Northwind Logistics", domain: "northwind.io" }, // a client in More like this
      { company: "Fernhill Schools", domain: "fernhill.edu" }, // emailed in the last 90 days
    ];
    let i = 0;
    setFixtureHandler("lead_research", () => {
      const b = bad[i++];
      if (b) {
        const p = { ...pool("Helio Health"), company: b.company, domain: b.domain };
        return { json: fixtureLeadJson(p, "2026-12-07"), searchResults: fixtureSearchResults(p) };
      }
      setFixtureHandler("lead_research", undefined);
      return { json: { none: true } };
    });
    const first = await runFor(user.id, google);
    expect(first.rows.map((r) => r.domain)).not.toContain("northwind.io");
    expect(first.rows.map((r) => r.domain)).not.toContain("fernhill.edu");
    expect(first.run.context!.excludedDomains).toEqual(expect.arrayContaining(["northwind.io", "fernhill.edu"]));

    const second = await runFor(user.id, google);
    const all = await db.select().from(s.leads).where(eq(s.leads.userId, user.id));
    expect(new Set(all.map((l) => l.domain)).size).toBe(all.length);
    expect(second.rows.length).toBeGreaterThan(0);
  });

  it("no email is stored without a source; enrichment uses the user's key (R4, R8)", async () => {
    const { user, google } = await userWithIcp(db);
    const plain = await runFor(user.id, google);
    for (const l of plain.rows) if (l.email) expect(l.emailSource).toMatch(/^https:\/\//);
    expect(plain.rows.find((l) => l.company === "Helio Health")!.email).toBeNull();

    await db.delete(s.leads).where(eq(s.leads.userId, user.id));
    await db
      .update(s.users)
      .set({ enrichmentProvider: "apollo", enrichmentKeyEnc: encrypt("apollo-test-key") })
      .where(eq(s.users.id, user.id));
    const enriched = await runFor(user.id, google);
    const helio = enriched.rows.find((l) => l.company === "Helio Health")!;
    expect(helio).toMatchObject({ email: "anika.rao@helio-health.test", emailSource: "apollo" });
    for (const l of enriched.rows) if (l.email) expect(l.emailSource).toBeTruthy();
  });

  it("drops emails and LinkedIn URLs that did not come from search results (R4, R5)", async () => {
    const { user, google } = await userWithIcp(db);
    setFixtureHandler("lead_research", () => {
      setFixtureHandler("lead_research", () => ({ json: { none: true } }));
      const p = pool("Helio Health");
      return {
        json: { ...fixtureLeadJson(p, "2026-12-07"), email: "anika@helio-health.test", emailSourceUrl: "https://made-up.test/page", linkedinUrl: "https://www.linkedin.com/in/guessed-profile" },
        searchResults: fixtureSearchResults(p),
      };
    });
    // The lookup also proposes a URL that was not a search result.
    setFixtureHandler("linkedin_lookup", () => ({
      json: { match: "same", linkedinUrl: "https://www.linkedin.com/in/anika-rao-guessed", name: "Anika Rao", title: "Head of HR" },
      searchResults: [{ url: "https://www.linkedin.com/in/anika-rao-other", title: "Anika Rao - Designer - Somewhere Else | LinkedIn" }],
    }));
    expect((await runFor(user.id, google)).rows).toHaveLength(0); // no checked profile, so no lead

    setFixtureHandler("linkedin_lookup", undefined);
    setFixtureHandler("lead_research", () => {
      setFixtureHandler("lead_research", () => ({ json: { none: true } }));
      const p = pool("Ridgeline Learning");
      return { json: { ...fixtureLeadJson(p, "2026-12-07"), email: "isha@ridgeline-learning.test", emailSourceUrl: "https://made-up.test/page" }, searchResults: fixtureSearchResults(p) };
    });
    const { rows } = await runFor(user.id, google);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ email: null, emailSource: null, linkedinUrl: "https://www.linkedin.com/in/isha-menon-ridgeline-learning" });
  });

  it("discards a lead whose reason link does not resolve", async () => {
    const { user, google } = await userWithIcp(db);
    setFixtureHandler("lead_research", () => {
      setFixtureHandler("lead_research", () => ({ json: { none: true } }));
      const p = pool("Helio Health");
      const j = fixtureLeadJson(p, "2026-12-07");
      const dead = "https://news.example.test/dead/article";
      return {
        json: { ...j, reasonUrl: dead, evidence: [{ url: dead, publishedOn: j.reasonDate, quote: "x", kind: "reason" }] },
        searchResults: [...fixtureSearchResults(p), { url: dead }],
      };
    });
    const { rows } = await runFor(user.id, google);
    expect(rows).toHaveLength(0);
  });

  it("flags leads with evidence older than 90 days as No recent signal (R6)", async () => {
    const { user, google } = await userWithIcp(db);
    const { rows } = await runFor(user.id, google);
    expect(rows.find((l) => l.company === "Copperleaf Bank")!.noRecentSignal).toBe(true);
    expect(rows.find((l) => l.company === "Helio Health")!.noRecentSignal).toBe(false);
  });

  const cappedRun = async (costCapUsd: number) => {
    const { user, google } = await userWithIcp(db);
    const run = await createRun(db, user.id);
    await db.update(s.researchRuns).set({ costCapUsd }).where(eq(s.researchRuns.id, run.id));
    await executeRun(db, run.id, deps(google));
    const after = (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!;
    const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.runId, run.id));
    return { after, calls, logged: calls.reduce((a, c) => a + c.costUsd, 0) };
  };

  it("stops before a lead that could pass the cost cap, and keeps the leads completed (cost controls)", async () => {
    const { after, logged } = await cappedRun(0.9);
    expect(after.status).toBe("stopped_cost_cap");
    expect(after.costUsd).toBeLessThanOrEqual(0.9);
    expect(after.costUsd).toBeCloseTo(logged, 4);
    expect(after.leadsCompleted).toBeGreaterThan(0);
    expect(after.leadsCompleted).toBeLessThan(10);
  });

  it("spends nothing when the cap is below the expected cost of one lead", async () => {
    const { after, calls } = await cappedRun(0.05);
    expect(after.status).toBe("stopped_cost_cap");
    expect(after.error).toMatch(/below the expected cost of one lead/);
    expect(calls).toHaveLength(0);
  });

  it("counts calls that gave no usable answer towards the cap", async () => {
    setFixtureHandler("lead_research", () => ({ json: { nonsense: true }, webSearches: 5 }));
    const { after, calls, logged } = await cappedRun(0.9);
    expect(after.leadsCompleted).toBe(0);
    expect(calls.length).toBeGreaterThan(1);
    expect(logged).toBeGreaterThan(0.05);
    expect(after.costUsd).toBeCloseTo(logged, 4);
    expect(after.costUsd).toBeLessThanOrEqual(0.9);
  });

  it("does not pay for a retry that would not fit in the budget", async () => {
    const { user } = await userWithIcp(db);
    setFixtureHandler("linkedin_lookup", () => ({ json: { nonsense: true }, webSearches: 2 }));
    const person = { name: "Asha Rao", title: "Head of L&D", company: "Helio Health", domain: "heliohealth.example" };
    const tight = await findLinkedIn(db, { userId: user.id, runId: null, today: "2026-12-17" }, person, [], 0.03);
    expect(await db.select().from(s.llmCalls).where(eq(s.llmCalls.step, "linkedin_lookup"))).toHaveLength(1);
    expect(tight.costUsd).toBeGreaterThan(0.015);
  });

  it("passes the last rejection reasons to the next run (R7)", async () => {
    const { user, google } = await userWithIcp(db);
    const first = await runFor(user.id, google);
    await rejectLead(db, user.id, first.rows[0]!.id, "Too small, under 50 staff");
    fixtureLog().length = 0;
    const second = await runFor(user.id, google);
    expect(second.run.context!.rejectionReasons).toEqual(["Too small, under 50 staff"]);
    const prompts = fixtureLog().filter((r) => r.step === "lead_research");
    expect(prompts[0]!.user).toContain("Too small, under 50 staff");
    const rejected = await db.select().from(s.leads).where(and(eq(s.leads.userId, user.id), eq(s.leads.outreachStatus, "rejected")));
    expect(rejected).toHaveLength(1);
  });

  it("respects the lead target and the limit of 3 runs per day (R1)", async () => {
    const { user, google } = await userWithIcp(db);
    await db.update(s.users).set({ leadTarget: 5 }).where(eq(s.users.id, user.id));
    const { rows } = await runFor(user.id, google);
    expect(rows).toHaveLength(5);
    await createRun(db, user.id);
    await createRun(db, user.id);
    await expect(createRun(db, user.id)).rejects.toBeInstanceOf(RunLimitError);
  });
});

describe("CSV export (E1)", () => {
  it("exports every R2 column plus status and dates", async () => {
    const { user, google } = await userWithIcp(db);
    await runFor(user.id, google);
    const csv = await leadsCsv(db, user.id);
    const [header, ...lines] = csv.trim().split("\r\n");
    expect(header!.split(",")).toEqual([...CSV_COLUMNS]);
    expect(lines).toHaveLength(10);
    for (const col of ["company", "website", "stakeholder_name", "title", "email", "email_source", "linkedin_url", "reason", "reason_url", "reason_date", "sub_persona", "fit_score", "sources", "outreach_status", "last_outreach_at", "created_at"]) {
      expect(CSV_COLUMNS).toContain(col);
    }
    expect(csv).toContain("Helio Health");
  });
});

describe("LinkedIn guardrail (R5)", () => {
  it("the link checker never requests a LinkedIn page", async () => {
    const spy = vi.spyOn(globalThis, "fetch");
    expect(await liveCheckUrl("https://www.linkedin.com/in/someone")).toBe(false);
    expect(await liveCheckUrl("https://in.linkedin.com/company/x")).toBe(false);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});

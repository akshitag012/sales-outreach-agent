import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import type { Db } from "@/db";
import { openRouterTransport } from "@/lib/llm/openrouter";
import { RESEARCH_POOL, fixtureLeadJson, fixtureSearchResults } from "@/lib/llm/fixture-handlers";
import { setFixtureHandler } from "@/lib/llm/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { checkLookup } from "@/lib/services/linkedin-lookup";
import { createRun, executeRun } from "@/lib/services/research";
import { testDb, userWithIcp } from "../helpers";

const desun = { name: "Shaoli Dutta", title: "Chief Executive Officer", company: "Desun Hospital", domain: "desunhospital.com" };
const url = (slug: string) => `https://linkedin.com/in/${slug}`;
const same = (slug: string, name: string) => ({ match: "same" as const, linkedinUrl: url(slug), name, title: "Chief Executive Officer" });

describe("LinkedIn lookup checks (R5)", () => {
  it("accepts a bare name as title when the excerpt or the person's own post shows the company", () => {
    expect(checkLookup(same("shaoli-dutta", "Shaoli Dutta"), [{ url: url("shaoli-dutta"), title: "Shaoli Dutta", excerpt: "CEO - Desun Hospital" }], desun)).toMatchObject({ replaced: false });
    const viaPost = [
      { url: url("shaolidutta"), title: "S Dutta", excerpt: "Chief Executive Officer, Kolkata" },
      { url: "https://www.linkedin.com/posts/shaolidutta_desun-hospital-activity-1", title: "Desun Hospital launches a centre | Shaoli Dutta" },
    ];
    expect(checkLookup(same("shaolidutta", "S Dutta"), viaPost, desun)).toMatchObject({ replaced: false, name: "Shaoli Dutta" });
    expect(checkLookup(same("shaolidutta", "S Dutta"), viaPost.slice(0, 1), desun)).toBeNull(); // nothing shows the company
  });

  it("matches an initial to the full name", () => {
    const p = { name: "G. Sukesh Reddy", title: "COO", company: "CARE Hospitals", domain: "carehospitals.com" };
    const hit = checkLookup({ ...same("g", "Garlapati Sukesh Reddy") }, [{ url: url("g"), title: "Garlapati Sukesh Reddy - Care Hospitals" }], p);
    expect(hit).toMatchObject({ replaced: false, name: "G. Sukesh Reddy" });
  });

  it("refuses a URL that is not a result, a different company, a company page and no match", () => {
    const results = [
      { url: url("shaoli-dutta"), title: "Shaoli Dutta", excerpt: "Designer at Somewhere Else" },
      { url: "https://linkedin.com/company/desun", title: "Shaoli Dutta Desun Hospital" },
    ];
    expect(checkLookup(same("made-up", "Shaoli Dutta"), results, desun)).toBeNull();
    expect(checkLookup(same("shaoli-dutta", "Shaoli Dutta"), results, desun)).toBeNull();
    expect(checkLookup({ ...same("x", "Shaoli Dutta"), linkedinUrl: results[1]!.url }, results, desun)).toBeNull();
    expect(checkLookup({ match: "none" }, results, desun)).toBeNull();
  });

  it("treats a different name as a replacement whatever the model calls it", () => {
    const p = { name: "Pavithra Arvind", title: "Head of HR", company: "MrMed", domain: "mrmed.in" };
    const r = [{ url: url("pavithra-sharma"), title: "Pavithra Sharma", excerpt: "Head of HR - MrMed (Current)" }];
    expect(checkLookup({ ...same("pavithra-sharma", "Pavithra Sharma"), title: "Head of HR" }, r, p)).toMatchObject({ replaced: true, name: "Pavithra Sharma", title: "Head of HR" });
  });
});

describe("LinkedIn lookup in a run", () => {
  let db: Db;
  beforeEach(async () => {
    db = await testDb();
    resetFixtureMailboxes();
  });
  afterEach(() => {
    setFixtureHandler("lead_research", undefined);
    setFixtureHandler("linkedin_lookup", undefined);
  });

  it("stores the current holder of the role, without the first person's email or team page", async () => {
    const { user, google } = await userWithIcp(db);
    const p = { ...RESEARCH_POOL.find((x) => x.company === "Helio Health")!, publicEmail: true };
    setFixtureHandler("lead_research", () => {
      setFixtureHandler("lead_research", () => ({ json: { none: true } }));
      return { json: fixtureLeadJson(p, "2026-12-07"), searchResults: fixtureSearchResults(p) };
    });
    setFixtureHandler("linkedin_lookup", () => ({
      json: { match: "replacement", linkedinUrl: url("meera-iyer"), name: "Meera Iyer", title: "Chief People Officer" },
      searchResults: [{ url: url("meera-iyer"), title: "Meera Iyer - Chief People Officer - Helio Health | LinkedIn" }],
    }));
    const run = await createRun(db, user.id);
    await executeRun(db, run.id, { google, checkUrl: fixtureCheckUrl });
    const [lead] = await db.select().from(s.leads).where(eq(s.leads.userId, user.id));
    expect(lead).toMatchObject({ stakeholderName: "Meera Iyer", title: "Chief People Officer", email: null, linkedinUrl: url("meera-iyer") });
    const ev = await db.select().from(s.evidence).where(and(eq(s.evidence.userId, user.id), eq(s.evidence.leadId, lead!.id)));
    expect(ev.some((e) => e.quote?.includes("Anika Rao"))).toBe(false);
    expect(ev.find((e) => e.kind === "linkedin")).toMatchObject({ url: url("meera-iyer"), quote: "Meera Iyer, Chief People Officer" });
  });
});

describe("OpenRouter search limited to a domain", () => {
  afterEach(() => vi.unstubAllGlobals());
  const reply = () => new Response(JSON.stringify({ choices: [{ message: { content: "{}", annotations: [{ type: "url_citation", url_citation: { url: url("a"), title: "A", content: "CEO at X" } }] } }], usage: { cost: 0.007 } }));
  const ask = (webSearch: { maxUses: number; allowedDomains?: string[] }) =>
    openRouterTransport.complete({ step: "linkedin_lookup", model: "m", system: "", user: "", maxTokens: 10, webSearch });

  it("uses Exa for people, keeps the excerpt, and retries one dropped connection", async () => {
    vi.stubEnv("OPENROUTER_API_KEY", "x");
    const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("fetch failed")).mockImplementation(async () => reply());
    vi.stubGlobal("fetch", fetchMock);
    const res = await ask({ maxUses: 2, allowedDomains: ["linkedin.com"] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).tools[0].parameters).toMatchObject({ engine: "exa", allowed_domains: ["linkedin.com"] });
    expect(res.searchResults).toEqual([expect.objectContaining({ url: url("a"), excerpt: "CEO at X" })]);

    await ask({ maxUses: 2 });
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body).tools[0].parameters).toMatchObject({ engine: "parallel" });
    vi.unstubAllEnvs();
  });
});

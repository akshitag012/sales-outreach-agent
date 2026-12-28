import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { readInput, setTransport } from "@/lib/llm";
import { fixtureLog, fixtureTransport, setFixtureHandler } from "@/lib/llm/fixture";
import { RESEARCH_POOL, fixtureLeadJson, fixtureSearchResults } from "@/lib/llm/fixture-handlers";
import { ceilingUsd } from "@/lib/llm/pricing";
import type { LlmRequest } from "@/lib/llm/types";
import { addClient } from "@/lib/services/clients";
import { buildRunContext, createRun, executeRun, inTurn, prepareRun, researchNextLead, researchWave } from "@/lib/services/research";
import { searchesLeft } from "@/lib/services/search-limit";
import { searchView } from "@/lib/services/user-view";
import type { LeadResearchVars } from "@/prompts/lead-research";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("lead_research", undefined);
  setTransport(undefined);
  vi.restoreAllMocks();
});

async function start(o: { cap?: number; target?: number } = {}) {
  const { user, google } = await userWithIcp(db);
  await addClient(db, user.id, { company: "Acme Burgers", relation: "current", about: "Quick service restaurant chain", work: "Training" });
  await addClient(db, user.id, { company: "Zesty Foods", relation: "talking", about: "Packaged snack company", work: null });
  await addClient(db, user.id, { company: "Nimbus Partners", relation: "current", about: null, work: null });
  const run = await createRun(db, user.id);
  await db.update(s.researchRuns).set({ costCapUsd: o.cap ?? 4, leadTarget: o.target ?? 10 }).where(eq(s.researchRuns.id, run.id));
  const deps = { google, checkUrl: fixtureCheckUrl };
  await prepareRun(db, run.id, deps);
  const get = async () => (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!;
  const rows = () => db.select().from(s.leads).where(eq(s.leads.runId, run.id));
  return { user, run, deps, get, rows };
}
const vars = () => fixtureLog().filter((r) => r.step === "lead_research").map((r) => readInput<LeadResearchVars>(r.user));

describe("Research uses the client list", () => {
  it("passes the clients to the search, and keeps every one of them out of the results", async () => {
    const { user, run, deps, get, rows } = await start();
    // The same company with another ending, on another domain.
    const p = { ...RESEARCH_POOL[0]!, company: "ACME Burgers Pvt. Ltd.", domain: "acme-burgers.test" };
    setFixtureHandler("lead_research", () => ({ json: fixtureLeadJson(p, "2026-12-07"), searchResults: fixtureSearchResults(p) }));
    await researchNextLead(db, run.id, deps);
    expect(await rows()).toHaveLength(0);
    expect((await get()).error).toMatch(/Acme Burgers/i);
    expect(vars()[0]!.clients).toEqual(expect.arrayContaining([{ company: "Zesty Foods", about: "Packaged snack company", relation: "talking", work: null }]));
    const ctx = await buildRunContext(db, user.id, deps);
    expect(ctx.excludedCompanies).toEqual(expect.arrayContaining(["zesty foods", "nimbus partners"]));
  });

  it("works without a client list or a Google connection, and logs no error for either", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const u = await createUser(db, "nogoogle@acme.test");
    const { deps } = await start();
    const ctx = await buildRunContext(db, u.id, deps);
    expect(ctx.clients).toEqual([]);
    expect(log).not.toHaveBeenCalled();
  });

  it("takes turns: relations mixed, the ones that say what they do first, another start each run", () => {
    const c = (company: string, relation: "current" | "talking" | "past", about: string | null = "x") => ({ company, relation, about, work: null });
    const all = [c("A", "current"), c("B", "current"), c("C", "talking"), c("D", "past"), c("E", "current", null)];
    expect(inTurn(all, 0).map((x) => x.company)).toEqual(["A", "C", "D", "B", "E"]);
    expect(inTurn(all, 1).map((x) => x.company)[0]).toBe("C");
    expect(new Set(inTurn(all, 3).map((x) => x.company)).size).toBe(5);
  });
});

describe("Searches side by side", () => {
  it("runs four at once, each like another client, and stores no company twice", async () => {
    const { run, deps, get, rows } = await start();
    let now = 0;
    let most = 0;
    setTransport({
      async complete(req) {
        if (req.step !== "lead_research") return fixtureTransport.complete(req);
        most = Math.max(most, ++now);
        await new Promise((r) => setTimeout(r, 20));
        now--;
        return fixtureTransport.complete(req);
      },
    });
    await researchWave(db, run.id, deps, 4);
    expect(most).toBe(4);
    expect((await get()).attempts).toBe(4);
    expect(vars().map((v) => v.sideBySide!.search)).toEqual([1, 2, 3, 4]);
    const like = vars().map((v) => v.lookLike!.company);
    expect(new Set(like).size).toBe(4);
    // The clients the list says something about come first.
    expect(like).toEqual(expect.arrayContaining(["Acme Burgers", "Zesty Foods"]));
    const found = await rows();
    expect((await get()).leadsCompleted).toBe(found.length);
    expect(new Set(found.map((l) => l.domain)).size).toBe(found.length);
  });

  it("keeps the first of two searches that find the same company", async () => {
    const { run, deps, get, rows } = await start();
    const p = RESEARCH_POOL[0]!;
    setFixtureHandler("lead_research", () => ({ json: fixtureLeadJson(p, "2026-12-07"), searchResults: fixtureSearchResults(p) }));
    await researchWave(db, run.id, deps, 4);
    expect(await rows()).toHaveLength(1);
    // Refused before the lookups are paid for.
    expect(fixtureLog().filter((r) => r.step === "linkedin_lookup")).toHaveLength(1);
    expect(await get()).toMatchObject({ attempts: 4, leadsCompleted: 1, status: "running" });
  });

  it("with a width of one it works as before: one search, no client to look like", async () => {
    const { run, deps, get } = await start();
    await researchNextLead(db, run.id, deps);
    expect((await get()).attempts).toBe(1);
    expect(vars()[0]).toMatchObject({ lookLike: null, sideBySide: null });
  });

  it("never starts more searches than leads are still wanted", async () => {
    const { run, deps, rows } = await start({ target: 2 });
    await researchWave(db, run.id, deps, 4);
    expect(vars()).toHaveLength(2);
    expect((await rows()).length).toBeLessThanOrEqual(2);
  });

  it("one search that fails does not stop the others or end the run", async () => {
    const { run, deps, get } = await start();
    setTransport({
      complete: (req) => (req.step === "lead_research" && readInput<LeadResearchVars>(req.user).sideBySide?.search === 2 ? Promise.reject(new TypeError("fetch failed")) : fixtureTransport.complete(req)),
    });
    await researchWave(db, run.id, deps, 4);
    expect(await get()).toMatchObject({ status: "running", attempts: 4 });
    expect((await get()).leadsCompleted).toBeGreaterThanOrEqual(2);
  });

  it("stays under the cap together when every call costs the most it can", async () => {
    for (const cap of [0.6, 1, 2]) {
      const { run, deps, get } = await start({ cap });
      let billed = 0;
      setTransport({
        async complete(req: LlmRequest) {
          const costUsd = ["lead_research", "linkedin_lookup", "person_profile"].includes(req.step)
            ? ceilingUsd("anthropic", req.model, { promptChars: req.system.length + req.user.length, maxTokens: req.maxTokens, searches: req.webSearch?.maxUses ?? 0 })
            : 0;
          billed += costUsd;
          return { ...(await fixtureTransport.complete(req)), costUsd };
        },
      });
      await executeRun(db, run.id, deps);
      setTransport(undefined);
      expect(billed).toBeLessThanOrEqual(cap);
      expect((await get()).status).toBe("stopped_cost_cap");
      db = await testDb();
    }
  });

  it("starts as many searches as the cap pays for in full, so a small cap means fewer at once", async () => {
    // The estimate for one lead on this provider is USD 0.63.
    for (const [cap, searches] of [[0.7, 1], [1.3, 2], [2, 3], [4, 4]] as const) {
      const { run, deps } = await start({ cap });
      fixtureLog().length = 0;
      await researchWave(db, run.id, deps, 4);
      expect(new Set(vars().map((v) => v.sideBySide?.search ?? 1)).size, `cap ${cap}`).toBe(searches);
      db = await testDb();
    }
  });

  it("asks fewer searches when a share is too small for a first call, before it ends the run", async () => {
    // Enough for the estimate of two leads, but not for the highest cost of two first calls.
    const { run, deps, get } = await start({ cap: 1.3 });
    await researchWave(db, run.id, deps, 4);
    expect((await get()).status).toBe("running");
    expect(vars().length).toBeGreaterThan(0);
  });

  it("a stopped search cannot spend or store once its wave is over", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const { run, deps, get, rows } = await start({ target: 1 });
    let answer: (() => void) | undefined;
    setTransport({
      async complete(req) {
        if (req.step === "lead_research") await new Promise<void>((r) => (answer = r));
        return fixtureTransport.complete(req);
      },
    });
    const wave = researchWave(db, run.id, deps, 4);
    await vi.waitFor(() => expect(answer).toBeTruthy());
    await vi.advanceTimersByTimeAsync(240_000);
    await wave;
    vi.useRealTimers();
    expect(await get()).toMatchObject({ attempts: 1, error: "A search took too long and was stopped" });
    answer!();
    await new Promise((r) => setTimeout(r, 300));
    expect(await rows()).toHaveLength(0);
    expect(fixtureLog().filter((r) => r.step === "linkedin_lookup")).toHaveLength(0);
    expect((await get()).attempts).toBe(1);
  });
});

describe("When the model cannot be reached", () => {
  it("stops after the first searches, says it was a fault, and does not blame the profile", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, run, deps, get } = await start();
    setFixtureHandler("lead_research", () => {
      throw new Error("OpenRouter 402: no credit");
    });
    for (let i = 0; i < 20 && !(await researchWave(db, run.id, deps)).done; i++);
    expect(await get()).toMatchObject({ status: "failed", leadsCompleted: 0, attempts: 4 });
    const search = await searchView(db, user.id, new Date());
    expect(search).toMatchObject({ broke: true, why: expect.stringContaining("Something went wrong on our side") });
    expect((await searchesLeft(db, user.id)).left).toBe(3);
  });

  it("goes on after one failure when other searches work", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { run, deps, get } = await start({ target: 5 });
    let n = 0;
    setFixtureHandler("lead_research", () => {
      if (n++ < 3) throw new Error("OpenRouter 400: odd");
      const p = RESEARCH_POOL[n % RESEARCH_POOL.length]!;
      return { json: fixtureLeadJson(p, "2026-12-07"), searchResults: fixtureSearchResults(p) };
    });
    for (let i = 0; i < 20 && !(await researchWave(db, run.id, deps)).done; i++);
    expect((await get()).status).toBe("completed");
  });
});

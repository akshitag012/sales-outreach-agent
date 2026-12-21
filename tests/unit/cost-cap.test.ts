import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { LlmBudgetError, runStep, setTransport } from "@/lib/llm";
import { fixtureTransport } from "@/lib/llm/fixture";
import { ceilingUsd } from "@/lib/llm/pricing";
import type { LlmRequest, LlmResponse } from "@/lib/llm/types";
import { createRun, executeRun, prepareRun, researchNextLead } from "@/lib/services/research";
import { leadResearchPrompt } from "@/prompts/lead-research";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => {
  setTransport(undefined);
  process.env.LLM_PROVIDER = "";
});

const RUN_STEPS = ["lead_research", "linkedin_lookup", "person_profile"];
const ceiling = (req: LlmRequest) =>
  ceilingUsd(process.env.LLM_PROVIDER === "openrouter" ? "openrouter" : "anthropic", req.model, {
    promptChars: req.system.length + req.user.length,
    maxTokens: req.maxTokens,
    searches: req.webSearch?.maxUses ?? 0,
  });

/** The fixture replies, billed by the test. `billed` is what the provider would really charge. */
function meter(price: (req: LlmRequest, n: number) => number, before?: (req: LlmRequest, n: number) => void) {
  const m = { billed: 0, calls: [] as LlmRequest[] };
  setTransport({
    async complete(req): Promise<LlmResponse> {
      if (!RUN_STEPS.includes(req.step)) return fixtureTransport.complete(req);
      const n = m.calls.push(req);
      const cost = price(req, n);
      m.billed += cost;
      before?.(req, n);
      return { ...(await fixtureTransport.complete(req)), costUsd: cost };
    },
  });
  return m;
}

async function start(cap = 2) {
  const { user, google } = await userWithIcp(db);
  const run = await createRun(db, user.id);
  await db.update(s.researchRuns).set({ costCapUsd: cap }).where(eq(s.researchRuns.id, run.id));
  const get = async () => (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!;
  return { user, run, get, deps: { google, checkUrl: fixtureCheckUrl } };
}

const research = (userId: string, vars: object, budgetUsd: number) =>
  runStep(db, {
    userId,
    prompt: leadResearchPrompt,
    vars: { today: "2026-12-21", excludedCompanies: [], excludedDomains: [], foundThisRun: [], ...vars } as never,
    schema: z.any(),
    tier: "sonnet",
    maxTokens: 6000,
    webSearch: { maxUses: 10, minUses: 4 },
    budgetUsd,
  }).catch((e) => e);

describe("The run cost cap is a hard stop", () => {
  for (const provider of ["anthropic", "openrouter"]) {
    for (const cap of [1, 2]) {
      it(`${provider}, cap $${cap}: holds when cheap leads are followed by the dearest calls possible`, async () => {
        process.env.LLM_PROVIDER = provider;
        const { run, get, deps } = await start(cap);
        // The first leads cost little, so the estimate for the next lead is far too low.
        const m = meter((req, n) => (n <= 9 ? 0.01 : ceiling(req)));
        await executeRun(db, run.id, deps);
        const after = await get();
        expect(m.billed).toBeLessThanOrEqual(cap);
        expect(after.costUsd).toBeCloseTo(m.billed, 4);
        expect(after.leadsCompleted).toBeGreaterThan(0);
      });
    }
  }

  it("searches less when little is left, tells the model, and sends nothing when too little is left", async () => {
    const u = await createUser(db, "a@acme.test");
    const m = meter(() => 0.01);
    await research(u.id, { searchBudget: 10 }, 5);
    await research(u.id, { searchBudget: 10 }, 0.5);
    expect(m.calls[0]!.webSearch!.maxUses).toBe(10);
    const fewer = m.calls[1]!.webSearch!.maxUses;
    expect(fewer).toBeGreaterThanOrEqual(4);
    expect(fewer).toBeLessThan(10);
    expect(m.calls[1]!.user).toContain(`"searchBudget": ${fewer}`);
    expect(await research(u.id, { searchBudget: 10 }, 0.1)).toBeInstanceOf(LlmBudgetError);
    expect(m.calls).toHaveLength(2);
  });

  it("counts a dropped connection at its highest cost, since it may have been billed", async () => {
    const { run, get, deps } = await start();
    const m = meter(ceiling, (req, n) => {
      if (req.step === "lead_research" && n % 2) throw new TypeError("fetch failed");
    });
    await executeRun(db, run.id, deps);
    expect(m.billed).toBeGreaterThan(0);
    expect(m.billed).toBeLessThanOrEqual(2);
    expect((await get()).costUsd).toBeCloseTo(m.billed, 4);
  });

  it("charges nothing for a request that never left", async () => {
    const u = await createUser(db, "a@acme.test");
    setTransport({ complete: () => Promise.reject(new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } })) });
    expect((await research(u.id, {}, 2)).costUsd).toBe(0);
    expect((await db.select().from(s.llmCalls))[0]!.costUsd).toBe(0);
  });

  it("a job that dies during a call still has that call on record when it is retried", async () => {
    const { run, get, deps } = await start(1);
    await prepareRun(db, run.id, deps);
    // The server stops during the first call: the reply never arrives and nothing after it runs.
    let sent: LlmRequest | undefined;
    await new Promise<void>((resolve) => {
      setTransport({
        complete(req) {
          sent = req;
          resolve();
          return new Promise(() => {});
        },
      });
      void researchNextLead(db, run.id, deps);
    });
    const lost = ceiling(sent!);
    const m = meter(ceiling);
    await executeRun(db, run.id, deps);
    expect(lost + m.billed).toBeLessThanOrEqual(1);
    expect((await get()).status).toBe("stopped_cost_cap");
  });
});

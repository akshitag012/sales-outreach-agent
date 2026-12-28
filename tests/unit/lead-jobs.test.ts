import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setDb, type Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl, setUrlChecker } from "@/lib/links";
import { readInput, setTransport } from "@/lib/llm";
import { fixtureLog, fixtureTransport } from "@/lib/llm/fixture";
import { addClient, matchKey } from "@/lib/services/clients";
import { createRun } from "@/lib/services/research";
import { companiesFn, draftsFn, researchRunFn } from "@/jobs/functions";
import { handlers } from "@/jobs/handlers";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  setDb(db);
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  setTransport(undefined);
  setUrlChecker(undefined);
  vi.restoreAllMocks();
});

async function start(target = 6) {
  const { user } = await userWithIcp(db);
  await addClient(db, user.id, { company: "Acme Bank", relation: "current", about: "Private bank for shopkeepers", work: "Training for branch managers" });
  const run = await createRun(db, user.id);
  await db.update(s.researchRuns).set({ leadTarget: target, costCapUsd: 5 }).where(eq(s.researchRuns.id, run.id));
  const leads = () => db.select().from(s.leads).where(eq(s.leads.runId, run.id));
  const messages = () => db.select().from(s.messages).where(eq(s.messages.userId, user.id));
  const status = async () => (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!.status;
  return { user, run, leads, messages, status };
}

type Sent = { name: string; data: Record<string, unknown> };
/** Runs an Inngest function's own code with plain steps: each runs once, or `retries` times when it fails. */
async function runFunction(fn: unknown, data: object) {
  const sent: Sent[] = [];
  const steps: string[] = [];
  const step = {
    run: async (id: string, work: () => Promise<unknown>) => {
      steps.push(id);
      return JSON.parse(JSON.stringify((await work()) ?? null));
    },
    sendEvent: async (_: string, e: Sent | Sent[]) => void sent.push(...[e].flat()),
  };
  await (fn as { fn: (o: object) => Promise<unknown> }).fn({ event: { data }, step });
  return { sent, steps };
}

/** Something other than a model breaks once the first wave is over. */
const breakLater = () =>
  setUrlChecker(async (url) => {
    if (fixtureLog().filter((r) => r.step === "lead_research").length > 4) throw new RangeError("a bug");
    return fixtureCheckUrl(url);
  });

describe("A search, with descriptions, comparisons and drafts", () => {
  it("has drafts for the first leads while the search is still going on, and uses the comparison in them", async () => {
    const { user, run, leads, messages, status } = await start();
    let draftsDuringSearch = 0;
    setTransport({
      async complete(req) {
        if (req.step === "lead_research" && fixtureLog().filter((r) => r.step === "lead_research").length >= 4) {
          await vi.waitFor(async () => expect((await messages()).length).toBeGreaterThan(0), { timeout: 5000 });
          draftsDuringSearch = (await messages()).length;
        }
        return fixtureTransport.complete(req);
      },
    });
    await handlers["research/run.requested"]({ userId: user.id, runId: run.id });
    expect(await status()).toBe("completed");
    expect(draftsDuringSearch).toBeGreaterThan(0);
    const rows = await leads();
    expect(rows).toHaveLength(6);
    const key = await matchKey(db, user.id);
    for (const l of rows) {
      expect(l.companyProfile).toBeTruthy();
      expect(l.clientMatch).toMatchObject({ key });
      expect(l.draftError).toBeNull();
    }
    expect(new Set((await messages()).map((m) => m.leadId)).size).toBe(6);
    // One description and one comparison a lead, though several jobs asked for them.
    expect(fixtureLog().filter((r) => r.step === "company_profile")).toHaveLength(6);
    const bank = rows.find((l) => l.company === "Copperleaf Bank")!;
    expect(bank.clientMatch).toMatchObject({ client: "Acme Bank", strength: "close" });
    const written = fixtureLog().filter((r) => r.step === "draft_writer").map((r) => readInput<DraftWriterVars>(r.user)).find((v) => v.lead.company === "Copperleaf Bank")!;
    expect(written.similarWork).toMatchObject({ what: "Private bank for shopkeepers", name: null });
  }, 20_000);

  it("keeps the leads of a search that breaks, and writes their drafts", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, run, leads, messages } = await start(10);
    breakLater();
    await handlers["research/run.requested"]({ userId: user.id, runId: run.id }).catch(() => {});
    const rows = await leads();
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set((await messages()).map((m) => m.leadId)).size).toBe(rows.length);
  }, 20_000);
});

describe("The same work on Inngest", () => {
  it("asks for descriptions and drafts after every wave, for the new leads only", async () => {
    const { user, run, leads, status } = await start();
    const { sent, steps } = await runFunction(researchRunFn, { userId: user.id, runId: run.id });
    expect(await status()).toBe("completed");
    const drafts = sent.filter((e) => e.name === "drafts/requested");
    expect(drafts.length).toBeGreaterThan(1);
    const ids = drafts.flatMap((e) => e.data.leadIds as string[]);
    expect(ids.sort()).toEqual((await leads()).map((l) => l.id).sort());
    expect(sent.filter((e) => e.name === "companies/requested").length).toBe(drafts.length + 1);
    // Step names must not repeat within a run.
    expect(new Set(steps).size).toBe(steps.length);
    expect(steps.filter((x) => x.startsWith("wave-")).length).toBeGreaterThan(1);

    for (const e of drafts) await runFunction(draftsFn, e.data);
    const written = await db.select({ leadId: s.messages.leadId }).from(s.messages).where(and(eq(s.messages.userId, user.id), eq(s.messages.status, "drafted")));
    expect(new Set(written.map((m) => m.leadId)).size).toBe(ids.length);
  }, 20_000);

  it("marks the run failed when a wave is out of retries, and still asks for the drafts of what it found", async () => {
    const { user, run, status } = await start(10);
    breakLater();
    const { sent } = await runFunction(researchRunFn, { userId: user.id, runId: run.id });
    expect(await status()).toBe("failed");
    expect(sent.some((e) => e.name === "drafts/requested")).toBe(true);
  }, 20_000);

  it("describes and compares older leads in batches until none are left", async () => {
    const { user } = await start();
    await db.insert(s.leads).values(Array.from({ length: 23 }, (_, i) => ({ userId: user.id, company: `Older ${i}`, domain: `older-${i}.test`, website: `https://older-${i}.test`, reason: "It opened an office." })));
    await runFunction(companiesFn, { userId: user.id });
    const rows = await db.select().from(s.leads).where(eq(s.leads.userId, user.id));
    expect(rows.filter((l) => l.companyProfile && l.clientMatch)).toHaveLength(23);
  }, 20_000);
});

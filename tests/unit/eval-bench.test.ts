import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixtureTransport } from "@/lib/llm/fixture";
import type { LlmRequest, LlmTransport } from "@/lib/llm/types";
import { Budget, BudgetError } from "@/scripts/eval/bench-transport";
import { evalMain } from "@/scripts/eval/cli";
import { hashSet, loadSet } from "@/scripts/eval/evalset";
import { checkLead } from "@/scripts/eval/grounding";
import { accepting, interval, percentile, results, reviewsCsv, summaryCsv, tables, toCsv } from "@/scripts/eval/metrics";
import { APP_DEFAULT, loadModels, priceOf, resolveArm } from "@/scripts/eval/models";
import { blindGroups, blindId, cleanUrl, loadReviews, saveReview, unblind, type BlindItem } from "@/scripts/eval/review";
import { evalGoogle } from "@/scripts/eval/runner";
import { loadRun, type Run } from "@/scripts/eval/store";

const ENV = { ...process.env };
let runs: string;
beforeEach(() => {
  runs = mkdtempSync(path.join(tmpdir(), "eval-"));
  // No test may reach the network.
  vi.stubGlobal("fetch", vi.fn(() => Promise.reject(new Error("network blocked in tests"))));
});
afterEach(() => {
  expect(fetch).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  process.env = { ...ENV };
  rmSync(runs, { recursive: true, force: true });
});

const SMALL = ["--items", "portea", "--max-leads", "1", "--max-draft-leads", "1", "--seed", "s1"];
async function bench(args: string[], mockTransport?: LlmTransport): Promise<Run> {
  const { dir } = await evalMain([...args, "--runs-dir", runs], { log: () => {}, run: { mockTransport } });
  return loadRun(dir!);
}
/** The fixtures, with one model misbehaving. */
const only = (model: string, act: (req: LlmRequest) => ReturnType<LlmTransport["complete"]>): LlmTransport => ({
  complete: (req) => (req.model === model ? act(req) : fixtureTransport.complete(req)),
});
const KIMI = "moonshotai/kimi-k3.1-pro";

const leadReview = (id: string, decision: "accept" | "reject", reviewer = "Asha") => ({
  itemId: id, kind: "lead", reviewer, decision, note: "",
  scores: { fit: decision === "accept" ? 5 : 2, grounding: "yes", contact: { name: true, title: true, email: false, linkedin: true } },
});
const draftReview = (id: string, decision: "accept" | "reject", reviewer = "Asha") => ({
  itemId: id, kind: "draft", reviewer, decision, note: "", scores: { accuracy: 5, relevance: 4, tone: 3 },
});
const review = (run: Run, i: BlindItem, decision: "accept" | "reject", reviewer?: string) =>
  saveReview(run, i.kind === "lead" ? leadReview(i.id, decision, reviewer) : draftReview(i.id, decision, reviewer));

describe("eval set and models", () => {
  it("is versioned and hashed by content", () => {
    const { set, hash } = loadSet("evals/sets/sample-accounts.v1.json");
    expect(set.items.map((i) => i.id)).toEqual(["portea", "coaching"]);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    const changed = structuredClone(set);
    changed.items[0]!.draftLeads[0]!.reason += " Edited.";
    expect(hashSet(changed)).not.toBe(hash);
    expect(hashSet(structuredClone(set))).toBe(hash);
  });

  it("resolves models through the app's own provider settings and leaves the environment alone", () => {
    const config = loadModels("evals/models.json");
    const before = { ...process.env };
    const haiku = resolveArm("haiku-5.5", config);
    expect(haiku.steps.lead_research).toMatchObject({ provider: "anthropic", model: "claude-haiku-5-5" });
    expect(haiku.steps.quality_check.model).toBe("qwen/qwen4-35b-a3b"); // the same checker for every model
    expect(haiku.env.LLM_MODEL_LEAD_RESEARCH).toBe("claude-haiku-5-5");
    const mix = resolveArm("deepseek-research-sonnet-drafts", config);
    expect([mix.steps.person_profile.provider, mix.steps.follow_up_writer.provider]).toEqual(["openrouter", "anthropic"]);
    expect(process.env).toEqual(before);

    process.env.LLM_PROVIDER = "openrouter";
    process.env.LLM_PROVIDER_DRAFT_WRITER = "anthropic";
    const app = resolveArm(APP_DEFAULT, config);
    expect([app.steps.lead_research.provider, app.steps.draft_writer.provider]).toEqual(["openrouter", "anthropic"]);
    expect(() => resolveArm("nope", config)).toThrow(/Unknown model "nope"/);
  });

  it("prices long Haiku prompts at the higher rate", () => {
    const p = loadModels("evals/models.json").models["haiku-5.5"]!.price;
    expect(priceOf(p, 100_000, 1_000, 2)).toBeCloseTo(0.01 + 0.0005 + 0.02, 8);
    expect(priceOf(p, 100_001, 1_000, 0)).toBeCloseTo(0.0500005 + 0.0025, 8);
  });
});

describe("runner", () => {
  it("gives every model identical inputs and records model, tokens, cost and latency", async () => {
    const seen: Record<string, string[]> = {};
    const run = await bench(["--models", "sonnet-5.5,kimi-k3.1-pro", ...SMALL], {
      complete: (req) => {
        if (req.step !== "quality_check") (seen[req.model] ??= []).push(`${req.step}\n${req.system}\n${req.user}`);
        return fixtureTransport.complete(req);
      },
    });
    expect(seen["claude-sonnet-5-5"]!.length).toBeGreaterThan(3);
    expect(seen[KIMI]).toEqual(seen["claude-sonnet-5-5"]);

    expect(run.manifest).toMatchObject({ mode: "mock", status: "finished", set: { id: "sample-accounts", version: 1, hash: loadSet("evals/sets/sample-accounts.v1.json").hash } });
    expect(run.outputs.map((o) => `${o.armId} ${o.kind}`).sort()).toEqual(
      ["kimi-k3.1-pro draft", "kimi-k3.1-pro draft", "kimi-k3.1-pro lead", "sonnet-5.5 draft", "sonnet-5.5 draft", "sonnet-5.5 lead"],
    );
    const c = run.calls.find((x) => x.armId === "kimi-k3.1-pro" && x.step === "lead_research")!;
    expect(c).toMatchObject({ provider: "openrouter", model: KIMI, servedModel: KIMI, status: "ok", costSource: "mock", webSearches: 3, isRetry: false });
    expect(c.costUsd).toBeCloseTo((c.inputTokens * 0.21 + c.outputTokens * 8.1) / 1e6 + 3 * 0.005, 8);
    expect(c.promptVersion).toBeTruthy();
  });

  it("writes follow ups and uses earlier emails from the set", async () => {
    const prompts: string[] = [];
    const run = await bench(["--models", "sonnet-5.5", "--tracks", "drafts"], {
      complete: (req) => {
        prompts.push(`${req.step} ${req.user}`);
        return fixtureTransport.complete(req);
      },
    });
    const drafts = run.outputs.flatMap((o) => (o.kind === "draft" ? [`${o.itemId} ${o.key} ${o.stepNumber}`] : []));
    expect(drafts).toHaveLength(8);
    expect(drafts).toContain("portea employer-follow-up:email 1");
    expect(drafts).toContain("coaching accelerator-follow-up:linkedin 1");
    expect(prompts.some((p) => p.startsWith("draft_writer") && p.includes("Home care claims flow for Coromandel"))).toBe(true);
    expect(prompts.some((p) => p.startsWith("follow_up_writer") && p.includes("Parents' care is often the part employees ask about first"))).toBe(true);
  });

  it("a slow model times out, is counted, and does not stop the others", async () => {
    let aborted = 0;
    const run = await bench(["--models", "kimi-k3.1-pro,sonnet-5.5", ...SMALL, "--timeout-s", "0.05"], only(KIMI, (req) => new Promise((_, reject) => {
      req.signal!.addEventListener("abort", () => {
        aborted++;
        reject(new Error("aborted"));
      });
    })));
    const [kimi, sonnet] = results(run, null);
    expect(aborted).toBeGreaterThan(0);
    expect(kimi!.reliability.timeoutRate).toBe(1);
    expect(kimi!.leads.found + kimi!.drafts.written).toBe(0);
    expect(kimi!.unknownCostCalls).toBe(kimi!.reliability.calls);
    expect(run.calls.find((c) => c.status === "timeout")!.costUsd).toBeNull();
    expect(sonnet!.leads.found).toBe(1);
    expect(sonnet!.drafts.written).toBe(2);
    expect(run.failures.some((f) => f.armId === "kimi-k3.1-pro" && /No reply within/.test(f.reason))).toBe(true);
  });

  it("a failing model is recorded as errors", async () => {
    const run = await bench(["--models", "kimi-k3.1-pro", ...SMALL], only(KIMI, () => Promise.reject(new Error("OpenRouter 404: no such model"))));
    const [r] = results(run, null);
    expect(r!.reliability.errorRate).toBe(1);
    expect(run.manifest.status).toBe("finished");
    expect(run.failures.map((f) => f.track).sort()).toEqual(["drafts", "drafts", "research", "research"]);
  });

  it("invalid JSON is a format failure with one retry, and is still paid for", async () => {
    const run = await bench(["--models", "kimi-k3.1-pro", ...SMALL, "--tracks", "research"], only(KIMI, async (req) => ({
      text: "Sorry, here is the lead", model: req.model, inputTokens: 1000, outputTokens: 10, webSearches: 1, searchResults: [], finishReason: "length",
    })));
    expect(run.calls.map((c) => [c.unit, c.status, c.isRetry])).toEqual([
      ["attempt-1", "schema_failed", false], ["attempt-1", "schema_failed", true], ["attempt-2", "schema_failed", false], ["attempt-2", "schema_failed", true],
    ]);
    const [r] = results(run, null);
    expect(r!.reliability).toMatchObject({ schemaFailureRate: 1, retryRate: 0.5, errorRate: 0 });
    expect(r!.leads.costUsd).toBeGreaterThan(0.02);
    expect(r!.leads.costPerLead).toBeNull();
    expect(run.calls[0]!.finishReason).toBe("length");
  });

  it("never creates a Gmail draft or calls Google", async () => {
    const g = evalGoogle([{ date: "2026-03-17", subject: "Earlier" }]);
    for (const k of ["createDraft", "getDraft", "getMessage", "refreshAccessToken", "exchangeCode"] as const) {
      expect(() => (g[k] as () => unknown)()).toThrow(/never calls Google/);
    }
    expect(await g.searchMessages("t", "from:@x.test newer_than:2y")).toHaveLength(1);
    expect(await g.searchMessages("t", "to:@x.test newer_than:2y")).toHaveLength(0);
  });
});

describe("spending limits", () => {
  it("makes no real call without --live, and loads no real adapter", async () => {
    const loadLive = vi.fn();
    process.env.ANTHROPIC_API_KEY = "x";
    process.env.OPENROUTER_API_KEY = "x";
    const { dir } = await evalMain(["--models", "sonnet-5.5", ...SMALL, "--max-usd", "50", "--runs-dir", runs], { log: () => {}, loadLive });
    expect(loadLive).not.toHaveBeenCalled();
    expect(loadRun(dir!).manifest.mode).toBe("mock");
  });

  it("refuses a live run with no cap, too low a cap, or a missing key, before loading any adapter", async () => {
    const loadLive = vi.fn();
    const go = (...a: string[]) => evalMain(["--models", "sonnet-5.5", "--live", "--runs-dir", runs, ...a], { log: () => {}, loadLive });
    process.env.ANTHROPIC_API_KEY = "x";
    process.env.OPENROUTER_API_KEY = "x";
    await expect(go()).rejects.toThrow("--live needs --max-usd");
    await expect(go("--max-usd", "1")).rejects.toThrow(/expected total .* is over --max-usd 1/);
    await expect(go("--max-usd", "50", "--max-usd-per-model", "0.5")).rejects.toThrow(/needs a cap of at least/);
    await expect(go("--max-usd", "lots")).rejects.toThrow("--max-usd must be a number");
    delete process.env.OPENROUTER_API_KEY;
    await expect(go("--max-usd", "50")).rejects.toThrow("OPENROUTER_API_KEY is not set");
    expect(loadLive).not.toHaveBeenCalled();
    expect(readdirSync(runs)).toEqual([]);
  });

  it("a dry run plans and prices the calls and saves nothing, even with --live", async () => {
    const lines: string[] = [];
    const loadLive = vi.fn();
    const { dir } = await evalMain(["--models", "sonnet-5.5,deepseek-v4.1-flash", "--live", "--dry-run", "--runs-dir", runs], { log: (s) => lines.push(s), loadLive });
    expect(dir).toBeNull();
    expect(loadLive).not.toHaveBeenCalled();
    expect(readdirSync(runs)).toEqual([]);
    expect(lines.join("\n")).toMatch(/Expected total: \$3\.37/);
    expect(lines.join("\n")).toContain("--live needs --max-usd");
  });

  it("uses the provider's own cost in a live run and stops before the cap can be passed", async () => {
    process.env.ANTHROPIC_API_KEY = "x";
    process.env.OPENROUTER_API_KEY = "x";
    // Stand-in for a real provider that costs far more than estimated.
    const costly: LlmTransport = { complete: async (req) => ({ ...(await fixtureTransport.complete(req)), costUsd: 0.3 }) };
    const { dir } = await evalMain(["--models", "deepseek-v4.1-flash", "--items", "portea", "--max-leads", "5", "--tracks", "research", "--live", "--max-usd", "1", "--runs-dir", runs], {
      log: () => {}, loadLive: async () => () => costly, run: { checkUrl: async () => true },
    });
    const run = loadRun(dir!);
    expect(run.manifest).toMatchObject({ mode: "live", status: "stopped_budget" });
    expect(run.manifest.arms[0]!.stoppedByBudget).toBe(true);
    const paid = run.calls.filter((c) => c.status !== "budget_refused");
    expect(paid.map((c) => [c.costUsd, c.costSource])).toEqual(Array(3).fill([0.3, "provider"]));
    expect(results(run, null)[0]!.reliability.notSentOverCap).toBe(1);
  });

  it("keeps money aside for calls in flight and for failed calls", () => {
    const b = new Budget(1, 0.6);
    b.reserve("a", 0.5);
    expect(() => b.reserve("a", 0.2)).toThrow(BudgetError); // per model
    b.reserve("b", 0.4);
    expect(() => b.reserve("c", 0.2)).toThrow(/total cap/);
    b.settle("a", 0.5, 0.1);
    expect(b.committedUsd).toBeCloseTo(0.5);
    b.reserve("c", 0.2);
    expect([...b.stoppedArms]).toEqual(["a", "c"]);
  });
});

describe("blinded review", () => {
  it("shows reviewers no model, provider, cost, speed, score or seed, in a seeded order", async () => {
    const run = await bench(["--models", "sonnet-5.5,haiku-5.5,kimi-k3.1-pro,deepseek-v4.1-flash", "--max-leads", "2", "--seed", "secret-seed"]);
    const groups = blindGroups(run);
    const text = JSON.stringify(groups);
    expect(text).not.toMatch(/sonnet|haiku|claude|kimi|moonshot|deepseek|qwen|anthropic|openrouter|secret-seed/i);
    expect(text).not.toMatch(/"(armId|model|provider|costUsd|latencyMs|auto|modelFitScore|unit|key|qualityPass)"/);
    expect(groups.flatMap((g) => g.items)).toHaveLength(run.outputs.length);
    expect(blindGroups(run)).toEqual(groups); // stable for a seed

    const armOf = new Map(run.outputs.map((o) => [blindId("secret-seed", o), o.armId]));
    const orders = groups.filter((g) => g.kind === "draft").map((g) => g.items.map((i) => armOf.get(i.id)).join());
    expect(new Set(orders).size).toBeGreaterThan(1); // position does not give the model away
  });

  it("strips tracking tags that name a search engine or model", () => {
    expect(cleanUrl("https://a.test/x?utm_source=openai&id=7")).toBe("https://a.test/x?id=7");
    expect(cleanUrl(null)).toBeNull();
  });

  it("validates reviews, keeps each reviewer's latest, and closes when unblinded", async () => {
    const run = await bench(["--models", "sonnet-5.5", ...SMALL]);
    const items = blindGroups(run).flatMap((g) => g.items);
    const lead = items.find((i) => i.kind === "lead")!;
    expect(() => saveReview(run, { ...leadReview(lead.id, "accept"), scores: { fit: 9 } })).toThrow();
    expect(() => saveReview(run, leadReview("nope", "accept"))).toThrow("No such item");
    expect(() => saveReview(run, draftReview(lead.id, "accept"))).toThrow("No such item");
    review(run, lead, "reject");
    review(run, lead, "accept");
    review(run, lead, "reject", "Ravi");
    expect(loadReviews(run.dir).map((r) => [r.reviewer, r.decision])).toEqual([["Asha", "accept"], ["Ravi", "reject"]]);
    unblind(run.dir);
    expect(() => review(run, lead, "accept")).toThrow(/no longer takes reviews/);
  });
});

describe("results", () => {
  it("works out cost per accepted lead and draft, and marks partial reviews", async () => {
    const run = await bench(["--models", "sonnet-5.5,kimi-k3.1-pro", "--items", "portea", "--max-leads", "2", "--tracks", "research,drafts"]);
    const items = blindGroups(run).flatMap((g) => g.items);
    const armOf = new Map(run.outputs.map((o) => [blindId(run.manifest.blindSeed, o), o.armId]));
    const of = (arm: string, kind: string) => items.filter((i) => i.kind === kind && armOf.get(i.id) === arm);
    const [l1, l2] = of("sonnet-5.5", "lead");
    review(run, l1!, "accept");
    review(run, l2!, "reject");
    for (const d of of("sonnet-5.5", "draft")) review(run, d, "accept");
    review(run, of("kimi-k3.1-pro", "lead")[0]!, "reject");

    const reviews = loadReviews(run.dir);
    const [sonnet, kimi] = results(run, reviews);
    const research = run.calls.filter((c) => c.armId === "sonnet-5.5" && c.track === "research").reduce((n, c) => n + c.costUsd!, 0);
    expect(sonnet!.leads).toMatchObject({ found: 2, reviewed: 2, accepted: 1, acceptanceRate: 0.5, provisional: false, fit: 3.5, grounding: 1, contact: 3 });
    expect(sonnet!.leads.costPerLead).toBeCloseTo(research / 2, 8);
    expect(sonnet!.leads.costPerAccepted).toBeCloseTo(research, 8); // two leads paid for, one accepted
    expect(sonnet!.drafts).toMatchObject({ written: 4, accepted: 4, accuracy: 5, relevance: 4, tone: 3 });
    expect(sonnet!.drafts.costPerAccepted).toBeCloseTo(sonnet!.drafts.costUsd / 4, 8);
    expect(kimi!.leads).toMatchObject({ reviewed: 1, accepted: 0, costPerAccepted: null, provisional: true });

    expect(JSON.stringify(tables(results(run, null), false))).not.toContain("human review");
    expect(tables([sonnet!, kimi!], true)[2]!.rows[1]![2]).toBe("none accepted");
    expect(summaryCsv([sonnet!, kimi!]).split("\n")).toHaveLength(4);
    const rows = reviewsCsv(run, reviews).trim().split("\n");
    expect(rows).toHaveLength(1 + 7);
    expect(rows[1]).toMatch(/^sonnet-5\.5,portea,lead,/);
  });

  it("gets the small sums right", () => {
    expect(percentile([40, 10, 30, 20], 50)).toBe(20);
    expect(percentile([40, 10, 30, 20], 95)).toBe(40);
    expect(percentile([], 50)).toBeNull();
    expect(accepting(1, [{ accepted: true }, { accepted: false }, { accepted: null }, { accepted: null }])).toMatchObject({ costPerAccepted: 0.5, provisional: true });
    const [lo, hi] = interval(2, 4)!;
    expect(lo).toBeCloseTo(0.15, 2);
    expect(hi).toBeCloseTo(0.85, 2);
    expect(toCsv([{ a: "=HYPERLINK(1)", b: 'say "hi", ok', c: -1 }])).toBe(`a,b,c\n'=HYPERLINK(1),"say ""hi"", ok",-1\n`);
  });

  it("checks cited URLs and LinkedIn matches against the search results", () => {
    const lead = {
      company: "Helio Health", website: null, stakeholderName: "Anika Rao", title: "Head of HR", subPersona: null, email: null, emailSource: null,
      linkedinUrl: "https://www.linkedin.com/in/anika", reason: "r", reasonUrl: "https://news.test/a", reasonDate: null, about: [],
    };
    const trace = (title: string) => [{
      armId: "a", itemId: "i", unit: "u", step: "lead_research" as const,
      text: JSON.stringify({ reasonUrl: "https://news.test/a", linkedinUrl: lead.linkedinUrl, evidence: [{ url: "https://invented.test/x" }] }),
      searchResults: [{ url: "http://www.news.test/a/" }, { url: lead.linkedinUrl, title }],
    }];
    expect(checkLead(lead, "helio-health.test", trace("Anika Rao - Head of HR - Helio Health | LinkedIn"))).toMatchObject({ citedUrls: 3, citedInSearch: 2, reasonInSearch: true, linkedin: "match" });
    expect(checkLead(lead, "helio-health.test", trace("Anika Rao - Brightline Advisory | LinkedIn")).linkedin).toBe("mismatch");
  });

  it("the bench is not imported by the app", () => {
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(d, e.name)] : []));
    expect(["app", "lib", "jobs", "components"].flatMap(walk).filter((f) => /scripts\/eval/.test(readFileSync(f, "utf8")))).toEqual([]);
  });
});

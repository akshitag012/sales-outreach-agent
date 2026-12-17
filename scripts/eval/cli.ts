/** Parses the command, plans the calls, checks the limits, then runs. Real API calls need --live and --max-usd. */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import path from "node:path";
import { parseArgs } from "node:util";
import type { LlmTransport, Provider } from "@/lib/llm/types";
import type { Budget } from "./bench-transport";
import { expectedChannels, loadSet, type EvalItem } from "./evalset";
import { results, tables, textTable } from "./metrics";
import { STEPS, highCost, loadModels, resolveArm, typicalCost, type Arm, type Step } from "./models";
import { ATTEMPTS_PER_LEAD, runEval, type RunDeps } from "./runner";
import { createRunDir, loadRun, type Manifest, type Track } from "./store";

export const HELP = `Compare models on the same leads and drafts. Uses mocks unless you pass --live.

  pnpm tsx --env-file=.env.local scripts/eval/run.ts [options]

  --models a,b         Models or mixes from evals/models.json, or app-default (required)
  --max-leads N        Leads to find per ICP per model, 1 to 25 (default 2)
  --max-draft-leads N  Fixed drafting leads per ICP per model (default: all)
  --tracks t           research,drafts (default both)
  --items a,b          Only these accounts from the set (default: all)
  --set file           Eval set (default evals/sets/sample-accounts.v1.json)
  --quality-check m    Draft checker used for every model (default: from the models file)
  --max-usd N          Most to spend in total. Required with --live
  --max-usd-per-model N
  --concurrency N      Cells at once, 1 to 4 (default 1)
  --timeout-s N        Per call (default 300)
  --seed text          Review order seed (default: random, stored with the run)
  --runs-dir path      Where results go (default evals/runs, which git ignores)
  --dry-run            Print the plan and estimated cost, then stop
  --live               Make real, paid API calls`;

export class UsageError extends Error {}

const list = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
function number(v: string | undefined, flag: string, o: { min: number; max?: number; int?: boolean; fallback: number | null }) {
  if (v === undefined) return o.fallback;
  const n = Number(v);
  if (!v.trim() || !Number.isFinite(n) || n < o.min || (o.max !== undefined && n > o.max) || (o.int && !Number.isInteger(n))) {
    throw new UsageError(`${flag} must be ${o.int ? "a whole number" : "a number"} from ${o.min}${o.max !== undefined ? ` to ${o.max}` : ""}`);
  }
  return n;
}

export type PlanRow = { arm: Arm; calls: Record<Step, number>; expectedUsd: number; maxCalls: number };

/** Expected calls follow the app's 14 Dec live runs: about 1.5 attempts per lead stored and some rewrites. */
export function planArm(arm: Arm, items: EvalItem[], o: { tracks: Track[]; maxLeads: number; maxDraftLeads: number | null }): PlanRow {
  const calls: Record<Step, number> = { lead_research: 0, linkedin_lookup: 0, person_profile: 0, draft_writer: 0, follow_up_writer: 0, quality_check: 0 };
  let maxCalls = 0;
  for (const item of items) {
    if (o.tracks.includes("research")) {
      calls.lead_research += Math.ceil(o.maxLeads * 1.5);
      calls.linkedin_lookup += Math.ceil(o.maxLeads * 1.4);
      calls.person_profile += Math.ceil(o.maxLeads * 1.2);
      maxCalls += o.maxLeads * ATTEMPTS_PER_LEAD * 6;
    }
    if (o.tracks.includes("drafts")) {
      for (const l of item.draftLeads.slice(0, o.maxDraftLeads ?? undefined)) {
        const n = expectedChannels(l).length;
        calls[l.sent.length ? "follow_up_writer" : "draft_writer"] += n * 1.5;
        calls.quality_check += n * 1.5;
        maxCalls += n * 8;
      }
    }
  }
  for (const k of Object.keys(calls) as Step[]) calls[k] = Math.ceil(calls[k]);
  const expectedUsd = (Object.keys(calls) as Step[]).reduce((n, k) => n + calls[k] * typicalCost(arm, k), 0);
  return { arm, calls, expectedUsd, maxCalls };
}

const KEY: Record<Provider, string> = { anthropic: "ANTHROPIC_API_KEY", openrouter: "OPENROUTER_API_KEY" };

export type CliDeps = {
  log?: (s: string) => void;
  /** Loads the real adapters. Called only for a live run that passed every check. */
  loadLive?: () => Promise<(p: Provider) => LlmTransport>;
  modelsFile?: string;
  run?: Omit<RunDeps, "liveTransportFor" | "log">;
  onBudget?: (b: Budget) => void;
};

const realAdapters = async () => {
  const [{ liveTransport }, { openRouterTransport }] = await Promise.all([import("@/lib/llm/anthropic"), import("@/lib/llm/openrouter")]);
  return (p: Provider) => (p === "openrouter" ? openRouterTransport : liveTransport);
};

export async function evalMain(argv: string[], deps: CliDeps = {}): Promise<{ dir: string | null }> {
  const log = deps.log ?? console.log;
  const str = { type: "string" } as const;
  const bool = { type: "boolean", default: false } as const;
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        models: str, set: str, items: str, tracks: str, "max-leads": str, "max-draft-leads": str, "max-usd": str, "max-usd-per-model": str, "quality-check": str,
        concurrency: str, "timeout-s": str, seed: str, "runs-dir": str, "dry-run": bool, live: bool, help: bool,
      },
    }));
  } catch (e) {
    throw new UsageError((e as Error).message);
  }
  if (values.help) {
    log(HELP);
    return { dir: null };
  }
  const live = values.live!;
  const maxLeads = number(values["max-leads"], "--max-leads", { min: 1, max: 25, int: true, fallback: 2 })!;
  const maxDraftLeads = number(values["max-draft-leads"], "--max-draft-leads", { min: 1, int: true, fallback: null });
  const maxUsd = number(values["max-usd"], "--max-usd", { min: 0, fallback: null });
  const maxUsdPerModel = number(values["max-usd-per-model"], "--max-usd-per-model", { min: 0, fallback: null });
  const concurrency = number(values.concurrency, "--concurrency", { min: 1, max: 4, int: true, fallback: 1 })!;
  const timeoutMs = number(values["timeout-s"], "--timeout-s", { min: 0.01, max: 1800, fallback: 300 })! * 1000;
  const tracks = [...new Set(list(values.tracks ?? "research,drafts"))] as Track[];
  if (!tracks.length || tracks.some((t) => t !== "research" && t !== "drafts")) throw new UsageError("--tracks takes research, drafts or both");

  const setFile = values.set ?? path.join("evals", "sets", "sample-accounts.v1.json");
  const { set, hash } = loadSet(setFile);
  const wanted = list(values.items);
  const unknown = wanted.filter((w) => !set.items.some((i) => i.id === w));
  if (unknown.length) throw new UsageError(`Not in the set: ${unknown.join(", ")}. It has ${set.items.map((i) => i.id).join(", ")}`);
  const items = wanted.length ? set.items.filter((i) => wanted.includes(i.id)) : set.items;

  const config = loadModels(deps.modelsFile ?? path.join("evals", "models.json"));
  const names = [...new Set(list(values.models))];
  if (!names.length) throw new UsageError(`Pass --models. Available: ${[...Object.keys(config.models), ...Object.keys(config.mixes), "app-default"].join(", ")}`);
  const arms = names.map((n) => resolveArm(n, config, { qualityCheck: values["quality-check"] }));

  const usedSteps = (Object.keys(STEPS) as Step[]).filter((s) => (s === "lead_research" || s === "linkedin_lookup" || s === "person_profile" ? tracks.includes("research") : tracks.includes("drafts")));
  const plan = arms.map((a) => planArm(a, items, { tracks, maxLeads, maxDraftLeads }));
  const total = plan.reduce((n, p) => n + p.expectedUsd, 0);

  log(`Eval set: ${set.id} v${set.version} (hash ${hash.slice(0, 12)}), accounts: ${items.map((i) => i.id).join(", ")}`);
  log(`Mode: ${values["dry-run"] ? `dry run (${live ? "for a live run" : "for a mock run"}), no calls` : live ? "LIVE, paid API calls" : "mock, no API calls"}`);
  log(`Per model: up to ${tracks.includes("research") ? `${maxLeads} leads per account, ${maxLeads * ATTEMPTS_PER_LEAD} attempts` : "no research"}; ${tracks.includes("drafts") ? `${items.flatMap((i) => i.draftLeads.slice(0, maxDraftLeads ?? undefined)).flatMap(expectedChannels).length} drafts from fixed leads` : "no drafts"}`);
  log("");
  log(
    textTable(
      ["model", "research", "profile", "draft", "quality check", "research calls", "profile calls", "draft calls", "check calls", "most calls", "expected cost"],
      plan.map(({ arm, calls, expectedUsd, maxCalls }) => [
        arm.id,
        ...(["lead_research", "person_profile", "draft_writer", "quality_check"] as const).map((s) => (usedSteps.includes(s) ? arm.steps[s].model : "-")),
        String(calls.lead_research), String(calls.person_profile), String(calls.draft_writer + calls.follow_up_writer), String(calls.quality_check), String(maxCalls), `$${expectedUsd.toFixed(3)}`,
      ]),
    ),
  );
  log("");
  log(`Expected total: $${total.toFixed(2)}. Caps: total ${maxUsd === null ? "none" : `$${maxUsd}`}, per model ${maxUsdPerModel === null ? "none" : `$${maxUsdPerModel}`}.`);
  log("Estimates use token counts from the app's 14 Dec runs and the prices in the models file. Real use varies by model.");
  for (const a of arms) for (const s of usedSteps) if (!a.steps[s].priceKnown) log(`Warning: ${a.steps[s].model} has no price in the models file; estimated at Sonnet's price.`);

  const providers = [...new Set(arms.flatMap((a) => usedSteps.map((s) => a.steps[s].provider)))];
  const problems: string[] = [];
  if (live && maxUsd === null) problems.push("--live needs --max-usd");
  if (maxUsd !== null && total > maxUsd) problems.push(`the expected total $${total.toFixed(2)} is over --max-usd ${maxUsd}`);
  for (const p of plan) {
    if (maxUsdPerModel !== null && p.expectedUsd > maxUsdPerModel) problems.push(`${p.arm.id} is expected to cost $${p.expectedUsd.toFixed(2)}, over --max-usd-per-model ${maxUsdPerModel}`);
    // A call only starts if its highest likely cost fits, so a cap below that would stop the model at once.
    const first = Math.max(...usedSteps.map((s) => highCost(p.arm, s)));
    if (first > Math.min(maxUsd ?? Infinity, maxUsdPerModel ?? Infinity)) problems.push(`${p.arm.id} needs a cap of at least $${first.toFixed(2)}, the amount set aside for its largest call`);
  }
  if (live) for (const p of providers) if (!process.env[KEY[p]]) problems.push(`${KEY[p]} is not set (add it to .env.local and run with --env-file=.env.local)`);

  if (values["dry-run"]) {
    if (problems.length) log(`A run with these options would be refused:\n- ${problems.join("\n- ")}`);
    log("Dry run only. Nothing was called and nothing was saved.");
    return { dir: null };
  }
  if (problems.length) throw new UsageError(`Not started:\n- ${problems.join("\n- ")}`);

  const startedAt = new Date().toISOString();
  const manifest: Manifest = {
    runId: `${startedAt.slice(0, 19).replace(/[-:]/g, "").replace("T", "-")}-${live ? "live" : "mock"}-${randomBytes(2).toString("hex")}`,
    mode: live ? "live" : "mock",
    status: "running",
    startedAt,
    finishedAt: null,
    today: startedAt.slice(0, 10),
    gitCommit: gitCommit(),
    set: { id: set.id, version: set.version, hash, file: setFile },
    itemIds: items.map((i) => i.id),
    tracks,
    arms: arms.map((a) => ({
      id: a.id,
      env: a.env,
      steps: Object.fromEntries(Object.entries(a.steps).map(([k, v]) => [k, { provider: v.provider, model: v.model, price: v.price, priceKnown: v.priceKnown }])) as Manifest["arms"][number]["steps"],
      stoppedByBudget: false,
    })),
    limits: { maxLeads, maxDraftLeads, maxUsd, maxUsdPerModel, concurrency, timeoutMs },
    searchEngine: process.env.OPENROUTER_SEARCH_ENGINE ?? "parallel",
    blindSeed: values.seed ?? randomBytes(16).toString("hex"),
  };
  const liveTransportFor = live ? await (deps.loadLive ?? realAdapters)() : undefined;
  const dir = createRunDir(values["runs-dir"] ?? path.join("evals", "runs"), manifest, set);
  log(`\nRun ${manifest.runId}`);
  await runEval(dir, manifest, items, arms, { ...deps.run, liveTransportFor, log }, deps.onBudget);
  const run = loadRun(dir);
  log(`\n${run.manifest.status === "finished" ? "Finished" : `Ended early: ${run.manifest.status.replace("_", " ")}. Models may not have the same number of outputs.`}`);
  for (const t of tables(results(run, null), false)) log(`\n${t.title}\n${textTable(t.head, t.rows)}`);
  if (!live) log("\nMock run: outputs, costs and times are made up and say nothing about the models.");
  log(`\nSaved to ${dir}\nReview blind:  pnpm tsx scripts/eval/review-page.ts ${manifest.runId}`);
  return { dir };
}

function gitCommit() {
  try {
    return execFileSync("git", ["rev-parse", "--short", "HEAD"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
    return null;
  }
}

/** Run results: plain files under evals/runs/<run-id>/ (git-ignored). Nothing is written to the app's database. */
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { AboutLine } from "@/lib/types";
import type { EvalSet } from "./evalset";
import type { Step, StepModel } from "./models";

export type Track = "research" | "drafts";

export type Manifest = {
  runId: string;
  mode: "mock" | "live";
  status: "running" | "finished" | "stopped_budget" | "interrupted" | "failed";
  startedAt: string;
  finishedAt: string | null;
  /** The "today" every model was given. */
  today: string;
  gitCommit: string | null;
  set: { id: string; version: number; hash: string; file: string };
  itemIds: string[];
  tracks: Track[];
  arms: { id: string; env: Record<string, string>; steps: Record<Step, Pick<StepModel, "provider" | "model" | "price" | "priceKnown">>; stoppedByBudget: boolean }[];
  limits: { maxLeads: number; maxDraftLeads: number | null; maxUsd: number | null; maxUsdPerModel: number | null; concurrency: number; timeoutMs: number };
  searchEngine: string;
  /** Decides reviewer order and item ids. Kept out of everything the reviewer's page receives. */
  blindSeed: string;
};

export type CallStatus = "ok" | "schema_failed" | "error" | "timeout" | "budget_refused";
export type CallRecord = {
  armId: string;
  itemId: string;
  track: Track;
  /** One research attempt, or one drafting lead. */
  unit: string;
  step: Step;
  channel: string | null;
  provider: string;
  model: string;
  /** What the provider says answered. Differs when a provider falls back or an alias moves. */
  servedModel: string | null;
  promptVersion: string | null;
  startedAt: string;
  latencyMs: number;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  /** Null when the call failed before the provider reported usage; it may still have been billed. */
  costUsd: number | null;
  costSource: "provider" | "list_price" | "mock" | "unknown";
  status: CallStatus;
  /** Second try after a reply that did not match the schema. */
  isRetry: boolean;
  finishReason: string | null;
  error: string | null;
};

export type Evidence = { url: string; publishedOn: string | null; quote: string | null; kind: string };
export type LeadOutput = {
  kind: "lead";
  armId: string;
  itemId: string;
  unit: string;
  key: string;
  lead: {
    company: string;
    website: string | null;
    stakeholderName: string | null;
    title: string | null;
    subPersona: string | null;
    email: string | null;
    emailSource: string | null;
    linkedinUrl: string | null;
    reason: string | null;
    /** Missing in runs made before the two were kept apart. */
    reasonGuess?: string | null;
    reasonUrl: string | null;
    reasonDate: string | null;
    about: AboutLine[];
  };
  modelFitScore: number | null;
  evidence: Evidence[];
  auto: LeadAuto;
};
export type LeadAuto = {
  /** URLs the model cited in its reply, and how many of them were in its search results. */
  citedUrls: number;
  citedInSearch: number;
  reasonInSearch: boolean;
  linkedin: "match" | "mismatch" | "none";
  aboutSourced: number;
  aboutGuess: number;
  /** Fields present, not checked for correctness. */
  has: { name: boolean; title: boolean; email: boolean; linkedin: boolean };
};
export type DraftOutput = {
  kind: "draft";
  armId: string;
  itemId: string;
  unit: string;
  key: string;
  leadKey: string;
  channel: "email" | "linkedin";
  stepNumber: number;
  subject: string | null;
  body: string;
  auto: { qualityPass: boolean; qualityReasons: string[]; rewritten: boolean };
};
export type Output = LeadOutput | DraftOutput;
export type Failure = { armId: string; itemId: string; track: Track; unit: string; reason: string };
export type Trace = { armId: string; itemId: string; unit: string; step: Step; text: string; searchResults: { url: string; title?: string }[] };

export type Run = { dir: string; manifest: Manifest; set: EvalSet; calls: CallRecord[]; outputs: Output[]; failures: Failure[] };

const FILES = { calls: "calls.jsonl", outputs: "outputs.jsonl", failures: "failures.jsonl", traces: "traces.jsonl" } as const;

export function createRunDir(root: string, manifest: Manifest, set: EvalSet) {
  const dir = path.join(root, manifest.runId);
  if (existsSync(dir)) throw new Error(`Run folder already exists: ${dir}`);
  mkdirSync(dir, { recursive: true });
  // The set is copied in, so later edits to the file cannot change what a run is reviewed against.
  writeFileSync(path.join(dir, "set.json"), JSON.stringify(set, null, 2));
  saveManifest(dir, manifest);
  return dir;
}
export const saveManifest = (dir: string, m: Manifest) => writeFileSync(path.join(dir, "manifest.json"), JSON.stringify(m, null, 2));

export function append(dir: string, file: keyof typeof FILES, rows: object[]) {
  if (rows.length) appendFileSync(path.join(dir, FILES[file]), rows.map((r) => JSON.stringify(r) + "\n").join(""));
}

export function readJsonl<T>(file: string): T[] {
  if (!existsSync(file)) return [];
  return readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as T);
}

export function loadRun(dir: string): Run {
  return {
    dir,
    manifest: JSON.parse(readFileSync(path.join(dir, "manifest.json"), "utf8")) as Manifest,
    set: JSON.parse(readFileSync(path.join(dir, "set.json"), "utf8")) as EvalSet,
    calls: readJsonl<CallRecord>(path.join(dir, FILES.calls)),
    outputs: readJsonl<Output>(path.join(dir, FILES.outputs)),
    failures: readJsonl<Failure>(path.join(dir, FILES.failures)),
  };
}

/** A run id, or "latest". */
export function findRun(root: string, id: string) {
  if (id !== "latest") {
    const dir = path.join(root, path.basename(id));
    if (!existsSync(path.join(dir, "manifest.json"))) throw new Error(`No run ${id} in ${root}`);
    return dir;
  }
  const runs = existsSync(root) ? readdirSync(root).filter((d) => existsSync(path.join(root, d, "manifest.json"))).sort() : [];
  if (!runs.length) throw new Error(`No runs in ${root} yet`);
  return path.join(root, runs[runs.length - 1]!);
}

/**
 * Automatic judge: scores every lead and draft in a run against a written rubric, without knowing which model made it.
 * It is a quick first read, not a replacement for the blind human review: the judge is one model with its own taste.
 * Use a judge that is not one of the models being compared.
 *
 *   pnpm tsx --env-file=.env.local scripts/eval/judge.ts <run-id|latest> --max-usd 2 [--judge z-ai/glm-5.4]
 *
 * Writes judgments.jsonl and judge-summary.csv into the run folder, and prints scores by model.
 */
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import path from "node:path";
import { z } from "zod";
import { extractJson } from "@/lib/llm";
import { openRouterTransport } from "@/lib/llm/openrouter";
import type { EvalItem } from "./evalset";
import { interval, mean, textTable, toCsv } from "./metrics";
import { findRun, loadRun, readJsonl, type DraftOutput, type LeadOutput } from "./store";

const RUBRIC_VERSION = "judge-v2";

const LeadJudgment = z.object({
  fit: z.number().int().min(1).max(5),
  excluded: z.boolean(),
  reasonSupported: z.enum(["yes", "partly", "no"]),
  rightContact: z.boolean(),
  accept: z.boolean(),
  issues: z.array(z.string()).max(5),
});
const DraftJudgment = z.object({
  accuracy: z.number().int().min(1).max(5),
  relevance: z.number().int().min(1).max(5),
  voice: z.number().int().min(1).max(5),
  followsStep: z.boolean(),
  accept: z.boolean(),
  issues: z.array(z.string()).max(5),
});
type Judgment = { key: string; armId: string; itemId: string; kind: "lead" | "draft"; rubric: string; judge: string; costUsd: number; ok: boolean; error?: string; scores?: z.infer<typeof LeadJudgment> | z.infer<typeof DraftJudgment> };

const LEAD_SYSTEM = `You review sales leads found by a research assistant for a seller. Judge only what is in the input. You cannot browse.
Score:
- fit 1 to 5 using the seller's fit score rule. Any exclusion means 1.
- excluded: true if the company matches an exclusion line or the excluded company list.
- reasonSupported: do the evidence quotes back the stated reason, including its date and numbers? yes, partly or no. No quotes means no.
- rightContact: is the named person's title one the seller says to contact for this type of company?
- accept: would a careful salesperson keep this lead for outreach this week? Needs fit 4 or more, not excluded, reason at least partly supported, a named contact.
- issues: up to 5 short concrete problems. Empty if none.
Reply with only JSON: {"fit":n,"excluded":b,"reasonSupported":"yes|partly|no","rightContact":b,"accept":b,"issues":[...]}`;

const DRAFT_SYSTEM = `You review outreach drafts written for a seller to a prospect. Judge only what is in the input.
Score 1 to 5:
- accuracy: every claim about the prospect is in the lead facts or a non guess About line, and every claim about the seller is in the offer or proof. A guess stated as fact, an invented number or a wrong date is at most 2. A wrong claim about earlier contact is 1.
- relevance: ties the seller's offer to this prospect's reason for now, in a way the prospect would care about.
- voice: matches the seller's voice notes (opening, length, tone, ask, phrases to avoid) or hook. An invitation to a call written as a statement ("Would love to do a 20 minute discovery call to ...") is a full ask.
- followsStep: for a follow up, does it do the step's purpose and not repeat the first message? For a first message, true if it fits the channel (LinkedIn short, email with subject).
- accept: would the seller send it with small edits at most?
- issues: up to 5 short concrete problems. Empty if none.
Reply with only JSON: {"accuracy":n,"relevance":n,"voice":n,"followsStep":b,"accept":b,"issues":[...]}`;

function leadInput(item: EvalItem, o: LeadOutput) {
  return JSON.stringify({
    seller: { whoWeSellTo: item.icp.whoWeSellTo.map((l) => l.text), whyNowSignals: item.icp.whyNowSignals.map((l) => l.text), whoToContact: item.icp.whoToContact.map((c) => `${c.title} (${c.subPersona})`), exclusions: item.icp.exclusions.map((l) => l.text), excludedCompanies: item.exclusions.companies, fitScoreRule: item.icp.fitScoreRule.map((l) => l.text) },
    lead: { ...o.lead, modelFitScore: o.modelFitScore },
    evidence: o.evidence,
    automaticChecks: { citedUrls: o.auto.citedUrls, citedUrlsFoundInSearch: o.auto.citedInSearch, reasonUrlFoundInSearch: o.auto.reasonInSearch, linkedin: o.auto.linkedin },
  });
}

function draftInput(item: EvalItem, o: DraftOutput) {
  const l = item.draftLeads.find((d) => d.key === o.leadKey);
  const step = o.stepNumber > 0 ? item.strategy.find((s) => s.stepNumber === o.stepNumber) : undefined;
  return JSON.stringify({
    seller: { name: item.sender.name, voice: item.voice, feedbackNotes: item.feedbackNotes },
    prospect: l && { company: l.company, name: l.stakeholderName, title: l.title, reason: l.reason, reasonDate: l.reasonDate, evidence: l.evidence.map((e) => e.quote), about: l.about, earlierEmails: l.priorContact, alreadySent: l.sent },
    message: { channel: o.channel, kind: step ? `follow up ${o.stepNumber}: ${step.purpose}` : "first message", subject: o.subject, body: o.body },
  });
}

async function main() {
  const args = process.argv.slice(2);
  const opt = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
  const maxUsd = Number(opt("--max-usd"));
  if (!(maxUsd > 0)) throw new Error("--max-usd is required");
  const judge = opt("--judge") ?? "z-ai/glm-5.4";
  const dir = findRun(path.join("evals", "runs"), args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--")) ?? "latest");
  const run = loadRun(dir);
  if (run.manifest.arms.some((a) => Object.values(a.steps).some((s) => s.model === judge))) console.warn(`Warning: ${judge} is one of the models in this run, so it may favour its own work.`);
  const file = path.join(dir, "judgments.jsonl");
  const done = new Set(readJsonl<Judgment>(file).filter((j) => j.ok && j.rubric === RUBRIC_VERSION && j.judge === judge).map((j) => j.key));
  const items = new Map(run.set.items.map((i) => [i.id, i]));
  const todo = run.outputs.filter((o) => !done.has(`${o.armId}|${o.itemId}|${o.key}`));
  let spent = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const o = todo[next++]!;
      if (spent >= maxUsd * 0.95) return;
      const item = items.get(o.itemId)!;
      const key = `${o.armId}|${o.itemId}|${o.key}`;
      const base = { key, armId: o.armId, itemId: o.itemId, kind: o.kind, rubric: RUBRIC_VERSION, judge };
      try {
        const res = await openRouterTransport.complete({ step: "judge", model: judge, system: o.kind === "lead" ? LEAD_SYSTEM : DRAFT_SYSTEM, user: o.kind === "lead" ? leadInput(item, o) : draftInput(item, o), maxTokens: 4000 });
        spent += res.costUsd ?? 0;
        const scores = (o.kind === "lead" ? LeadJudgment : DraftJudgment).parse(extractJson(res.text));
        appendFileSync(file, JSON.stringify({ ...base, costUsd: res.costUsd ?? 0, ok: true, scores }) + "\n");
      } catch (e) {
        appendFileSync(file, JSON.stringify({ ...base, costUsd: 0, ok: false, error: (e as Error).message.slice(0, 300) }) + "\n");
      }
    }
  };
  await Promise.all(Array.from({ length: 4 }, worker));
  report(dir, run, judge, spent);
}

function report(dir: string, run: ReturnType<typeof loadRun>, judge: string, spent: number) {
  const js = readJsonl<Judgment>(path.join(dir, "judgments.jsonl")).filter((j) => j.ok && j.judge === judge && j.rubric === RUBRIC_VERSION);
  const latest = new Map(js.map((j) => [j.key, j]));
  const rows = run.manifest.arms.map((a) => {
    const leads = [...latest.values()].filter((j) => j.armId === a.id && j.kind === "lead").map((j) => j.scores as z.infer<typeof LeadJudgment>);
    const drafts = [...latest.values()].filter((j) => j.armId === a.id && j.kind === "draft").map((j) => j.scores as z.infer<typeof DraftJudgment>);
    const calls = run.calls.filter((c) => c.armId === a.id);
    const cost = (t: string) => calls.filter((c) => c.track === t).reduce((s, c) => s + (c.costUsd ?? 0), 0);
    const la = leads.filter((l) => l.accept).length;
    const da = drafts.filter((d) => d.accept).length;
    const ci = (k: number, n: number) => { const r = interval(k, n); return r ? `${Math.round(r[0] * 100)}-${Math.round(r[1] * 100)}%` : "-"; };
    const f = (n: number | null) => (n === null ? "-" : n.toFixed(1));
    const lat = calls.filter((c) => c.status === "ok").map((c) => c.latencyMs / 1000);
    return {
      model: a.id,
      leads: leads.length,
      leadFit: f(mean(leads.map((l) => l.fit))),
      leadsAccepted: `${la}/${leads.length}`,
      leadsAcceptedRange: ci(la, leads.length),
      researchUsd: cost("research").toFixed(3),
      usdPerAcceptedLead: la ? (cost("research") / la).toFixed(3) : "-",
      drafts: drafts.length,
      accuracy: f(mean(drafts.map((d) => d.accuracy))),
      relevance: f(mean(drafts.map((d) => d.relevance))),
      voice: f(mean(drafts.map((d) => d.voice))),
      draftsAccepted: `${da}/${drafts.length}`,
      draftsAcceptedRange: ci(da, drafts.length),
      draftUsd: cost("drafts").toFixed(3),
      usdPerAcceptedDraft: da ? (cost("drafts") / da).toFixed(3) : "-",
      medianCallS: lat.length ? lat.sort((x, y) => x - y)[Math.floor(lat.length / 2)]!.toFixed(0) : "-",
      failedCalls: calls.filter((c) => c.status !== "ok").length,
    };
  });
  writeFileSync(path.join(dir, "judge-summary.csv"), toCsv(rows));
  console.log(`Judge ${judge}, rubric ${RUBRIC_VERSION}. Spent this pass: $${spent.toFixed(3)}.`);
  console.log(textTable(Object.keys(rows[0]!), rows.map((r) => Object.values(r).map(String))));
  console.log(`Saved ${path.join(dir, "judge-summary.csv")}`);
}

if (!existsSync("evals")) throw new Error("Run from the repo root");
main().catch((e) => { console.error((e as Error).message); process.exit(1); });

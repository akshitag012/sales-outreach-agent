/** Turns a run's records and reviews into per-model results. */
import type { Run, CallRecord, DraftOutput, LeadOutput, Output } from "./store";
import { expectedChannels } from "./evalset";
import { blindId, type Review } from "./review";

const sum = (n: number[]) => n.reduce((a, b) => a + b, 0);
export const mean = (n: number[]) => (n.length ? sum(n) / n.length : null);
/** Nearest rank. */
export function percentile(values: number[], p: number): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.max(0, Math.ceil((p / 100) * s.length) - 1)]!;
}
/** 95% Wilson interval for a share, to show how little a small sample says. */
export function interval(k: number, n: number): [number, number] | null {
  if (!n) return null;
  const z = 1.96;
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, c - h), Math.min(1, c + h)];
}
const ratio = (a: number, b: number) => (b ? a / b : null);

type Scored<O extends Output> = { output: O; reviews: Review[]; accepted: boolean | null };
/** Accepted means more than half of its reviewers accepted it; a tie is not accepted. */
const decide = (reviews: Review[]) => (reviews.length ? reviews.filter((r) => r.decision === "accept").length * 2 > reviews.length : null);

export type Accepting = {
  reviewed: number;
  accepted: number;
  acceptanceRate: number | null;
  acceptanceInterval: [number, number] | null;
  /** Null when nothing reviewed was accepted. */
  costPerAccepted: number | null;
  /** True until every output is reviewed: cost is then scaled to the reviewed share. */
  provisional: boolean;
};
export function accepting(costUsd: number, scored: { accepted: boolean | null }[]): Accepting {
  const reviewed = scored.filter((s) => s.accepted !== null).length;
  const accepted = scored.filter((s) => s.accepted).length;
  return {
    reviewed,
    accepted,
    acceptanceRate: ratio(accepted, reviewed),
    acceptanceInterval: interval(accepted, reviewed),
    costPerAccepted: accepted ? (costUsd * (reviewed / scored.length)) / accepted : null,
    provisional: reviewed < scored.length,
  };
}

const latency = (calls: CallRecord[]) => {
  const ms = calls.filter((c) => c.status === "ok" || c.status === "schema_failed").map((c) => c.latencyMs);
  return { p50: percentile(ms, 50), p95: percentile(ms, 95) };
};

export type ArmResult = ReturnType<typeof armResult>;

function armResult(run: Run, armId: string, reviews: Review[] | null) {
  const calls = run.calls.filter((c) => c.armId === armId);
  const sent = calls.filter((c) => c.status !== "budget_refused");
  const byTrack = (t: string) => calls.filter((c) => c.track === t);
  const cost = (cs: CallRecord[]) => sum(cs.map((c) => c.costUsd ?? 0));
  const scoredOf = <O extends Output>(outputs: O[]): Scored<O>[] =>
    outputs.map((output) => {
      const rs = (reviews ?? []).filter((r) => r.itemId === blindId(run.manifest.blindSeed, output));
      return { output, reviews: rs, accepted: decide(rs) };
    });
  // Average within an item first, so an item with more reviewers does not count more.
  const meanOf = (scored: Scored<Output>[], f: (r: Review) => number | null) =>
    mean(scored.map((s) => mean(s.reviews.map(f).filter((x): x is number => x !== null))).filter((x): x is number => x !== null));

  const leads = scoredOf(run.outputs.filter((o): o is LeadOutput => o.kind === "lead" && o.armId === armId));
  const drafts = scoredOf(run.outputs.filter((o): o is DraftOutput => o.kind === "draft" && o.armId === armId));
  const researchCost = cost(byTrack("research"));
  const draftCost = cost(byTrack("drafts"));
  const items = run.set.items.filter((i) => run.manifest.itemIds.includes(i.id));
  const has = (t: "research" | "drafts") => run.manifest.tracks.includes(t);
  const wantedLeads = has("research") ? items.length * run.manifest.limits.maxLeads : 0;
  const wantedDrafts = has("drafts") ? sum(items.flatMap((i) => i.draftLeads.slice(0, run.manifest.limits.maxDraftLeads ?? undefined).map((l) => expectedChannels(l).length))) : 0;
  const grounding = { yes: 1, partial: 0.5, no: 0 };
  const lead = (f: (r: Extract<Review, { kind: "lead" }>) => number) => meanOf(leads, (r) => (r.kind === "lead" ? f(r) : null));
  const draft = (f: (r: Extract<Review, { kind: "draft" }>) => number) => meanOf(drafts, (r) => (r.kind === "draft" ? f(r) : null));
  const autos = leads.map((l) => l.output.auto);
  const step = (...names: string[]) => latency(calls.filter((c) => names.includes(c.step)));
  const replied = sent.filter((c) => c.status === "ok" || c.status === "schema_failed").length;
  const arm = run.manifest.arms.find((a) => a.id === armId)!;

  return {
    arm: armId,
    models: arm.steps,
    stoppedByBudget: arm.stoppedByBudget,
    totalCostUsd: researchCost + draftCost,
    /** Calls that failed with no usage report; their cost is missing from every figure here. */
    unknownCostCalls: sent.filter((c) => c.costUsd === null).length,
    leads: {
      wanted: wantedLeads,
      found: leads.length,
      attempts: new Set(byTrack("research").map((c) => `${c.itemId}|${c.unit}`)).size,
      costUsd: researchCost,
      costPerLead: ratio(researchCost, leads.length),
      ...accepting(researchCost, leads),
      fit: lead((r) => r.scores.fit),
      grounding: lead((r) => grounding[r.scores.grounding]),
      contact: lead((r) => Object.values(r.scores.contact).filter(Boolean).length),
      research: step("lead_research"),
      profile: step("person_profile"),
      auto: {
        citedInSearch: ratio(sum(autos.map((a) => a.citedInSearch)), sum(autos.map((a) => a.citedUrls))),
        reasonInSearch: ratio(autos.filter((a) => a.reasonInSearch).length, autos.length),
        linkedinMatch: autos.filter((a) => a.linkedin === "match").length,
        linkedinMismatch: autos.filter((a) => a.linkedin === "mismatch").length,
        emailFound: autos.filter((a) => a.has.email).length,
      },
    },
    drafts: {
      wanted: wantedDrafts,
      written: drafts.length,
      costUsd: draftCost,
      costPerDraft: ratio(draftCost, drafts.length),
      ...accepting(draftCost, drafts),
      accuracy: draft((r) => r.scores.accuracy),
      relevance: draft((r) => r.scores.relevance),
      tone: draft((r) => r.scores.tone),
      writer: step("draft_writer", "follow_up_writer"),
      auto: { flagged: drafts.filter((d) => !d.output.auto.qualityPass).length, rewritten: drafts.filter((d) => d.output.auto.rewritten).length },
    },
    reliability: {
      calls: sent.length,
      errorRate: ratio(sent.filter((c) => c.status === "error").length, sent.length),
      timeoutRate: ratio(sent.filter((c) => c.status === "timeout").length, sent.length),
      schemaFailureRate: ratio(sent.filter((c) => c.status === "schema_failed").length, replied),
      retryRate: ratio(sent.filter((c) => c.isRetry).length, sent.length),
      notSentOverCap: calls.length - sent.length,
      servedByOther: sent.filter((c) => c.servedModel && c.servedModel !== c.model).length,
    },
  };
}

/** Without unblinding, reviews are left out: only cost, speed and errors per model. */
export function results(run: Run, reviews: Review[] | null) {
  return run.manifest.arms.map((a) => armResult(run, a.id, reviews));
}

const csvCell = (v: unknown) => {
  if (v === null || v === undefined) return "";
  let s = typeof v === "number" ? String(Math.round(v * 1e6) / 1e6) : String(v);
  // Spreadsheets run text starting with these as a formula.
  if (typeof v !== "number" && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (rows: Record<string, unknown>[]) => (rows.length ? [Object.keys(rows[0]!), ...rows.map((r) => Object.values(r))].map((r) => r.map(csvCell).join(",")).join("\n") + "\n" : "");

export function summaryCsv(rs: ArmResult[]) {
  return toCsv(
    rs.map((r) => ({
      model: r.arm,
      research_model: r.models.lead_research.model,
      profile_model: r.models.person_profile.model,
      draft_model: r.models.draft_writer.model,
      quality_check_model: r.models.quality_check.model,
      stopped_by_budget: r.stoppedByBudget,
      total_cost_usd: r.totalCostUsd,
      calls_with_unknown_cost: r.unknownCostCalls,
      leads_wanted: r.leads.wanted,
      leads_found: r.leads.found,
      lead_attempts: r.leads.attempts,
      research_cost_usd: r.leads.costUsd,
      cost_per_lead_usd: r.leads.costPerLead,
      leads_reviewed: r.leads.reviewed,
      leads_accepted: r.leads.accepted,
      lead_acceptance_rate: r.leads.acceptanceRate,
      cost_per_accepted_lead_usd: r.leads.costPerAccepted,
      cost_per_accepted_lead_provisional: r.leads.provisional,
      mean_fit_1_to_5: r.leads.fit,
      mean_grounding_0_to_1: r.leads.grounding,
      mean_contact_fields_0_to_4: r.leads.contact,
      auto_cited_urls_in_search: r.leads.auto.citedInSearch,
      auto_reason_in_search: r.leads.auto.reasonInSearch,
      auto_linkedin_match: r.leads.auto.linkedinMatch,
      auto_linkedin_mismatch: r.leads.auto.linkedinMismatch,
      auto_email_found: r.leads.auto.emailFound,
      drafts_wanted: r.drafts.wanted,
      drafts_written: r.drafts.written,
      draft_cost_usd: r.drafts.costUsd,
      cost_per_draft_usd: r.drafts.costPerDraft,
      drafts_reviewed: r.drafts.reviewed,
      drafts_accepted: r.drafts.accepted,
      draft_acceptance_rate: r.drafts.acceptanceRate,
      cost_per_accepted_draft_usd: r.drafts.costPerAccepted,
      cost_per_accepted_draft_provisional: r.drafts.provisional,
      mean_accuracy_1_to_5: r.drafts.accuracy,
      mean_relevance_1_to_5: r.drafts.relevance,
      mean_tone_1_to_5: r.drafts.tone,
      auto_drafts_flagged: r.drafts.auto.flagged,
      auto_drafts_rewritten: r.drafts.auto.rewritten,
      research_p50_ms: r.leads.research.p50,
      research_p95_ms: r.leads.research.p95,
      profile_p50_ms: r.leads.profile.p50,
      profile_p95_ms: r.leads.profile.p95,
      draft_p50_ms: r.drafts.writer.p50,
      draft_p95_ms: r.drafts.writer.p95,
      calls: r.reliability.calls,
      error_rate: r.reliability.errorRate,
      timeout_rate: r.reliability.timeoutRate,
      schema_failure_rate: r.reliability.schemaFailureRate,
      retry_rate: r.reliability.retryRate,
      calls_not_sent_over_cap: r.reliability.notSentOverCap,
      calls_served_by_other_model: r.reliability.servedByOther,
    })),
  );
}

/** One row per review, with the model revealed. */
export function reviewsCsv(run: Run, reviews: Review[]) {
  const byId = new Map(run.outputs.map((o) => [blindId(run.manifest.blindSeed, o), o]));
  return toCsv(
    reviews.flatMap((r) => {
      const o = byId.get(r.itemId);
      if (!o) return [];
      const l = r.kind === "lead" ? r.scores : null;
      const d = r.kind === "draft" ? r.scores : null;
      return [
        {
          model: o.armId, eval_item: o.itemId, kind: r.kind, output: o.kind === "lead" ? o.lead.company : o.key, reviewer: r.reviewer, reviewed_at: r.at, decision: r.decision,
          fit: l?.fit, grounding: l?.grounding, contact_name: l?.contact.name, contact_title: l?.contact.title, contact_email: l?.contact.email, contact_linkedin: l?.contact.linkedin,
          accuracy: d?.accuracy, relevance: d?.relevance, tone: d?.tone, note: r.note,
        },
      ];
    }),
  );
}

const usd = (n: number | null, d = 4) => (n === null ? "-" : `$${n.toFixed(d)}`);
const num = (n: number | null, d = 1) => (n === null ? "-" : n.toFixed(d));
const pct = (n: number | null) => (n === null ? "-" : `${Math.round(n * 100)}%`);
const secs = (n: number | null) => (n === null ? "-" : `${(n / 1000).toFixed(1)}s`);
const share = (a: Accepting) => (a.reviewed ? `${a.accepted}/${a.reviewed}${a.acceptanceInterval ? ` (${pct(a.acceptanceInterval[0])} to ${pct(a.acceptanceInterval[1])})` : ""}` : "-");

/** Display tables, shared by the terminal report and the results page. */
export function tables(rs: ArmResult[], unblinded: boolean) {
  const t = (title: string, head: string[], row: (r: ArmResult) => string[]) => ({ title, head, rows: rs.map(row) });
  const mark = (r: ArmResult) => `${r.arm}${r.stoppedByBudget ? " (stopped at cap)" : ""}`;
  const low = (r: ArmResult) => (r.unknownCostCalls ? ">=" : "");
  const out = [
    t("Cost and speed", ["model", "total", "leads found", "cost/lead", "drafts", "cost/draft", "research p50/p95", "draft p50/p95"], (r) => [
      mark(r), low(r) + usd(r.totalCostUsd), `${r.leads.found}/${r.leads.wanted}`, usd(r.leads.costPerLead), `${r.drafts.written}/${r.drafts.wanted}`, usd(r.drafts.costPerDraft),
      `${secs(r.leads.research.p50)} / ${secs(r.leads.research.p95)}`, `${secs(r.drafts.writer.p50)} / ${secs(r.drafts.writer.p95)}`,
    ]),
    t("Reliability and automatic checks", ["model", "calls", "errors", "timeouts", "bad format", "retries", "other model answered", "cited URLs in search", "LinkedIn match/mismatch", "email found", "drafts flagged"], (r) => [
      mark(r), String(r.reliability.calls), pct(r.reliability.errorRate), pct(r.reliability.timeoutRate), pct(r.reliability.schemaFailureRate), pct(r.reliability.retryRate), String(r.reliability.servedByOther),
      pct(r.leads.auto.citedInSearch), `${r.leads.auto.linkedinMatch}/${r.leads.auto.linkedinMismatch}`, String(r.leads.auto.emailFound), String(r.drafts.auto.flagged),
    ]),
  ];
  if (unblinded) {
    const cpa = (r: ArmResult, a: Accepting) => (a.reviewed && !a.accepted ? "none accepted" : `${a.accepted ? low(r) : ""}${usd(a.costPerAccepted)}${a.accepted && a.provisional ? " (partial)" : ""}`);
    out.push(
      t("Leads, human review", ["model", "accepted (95% range)", "cost/accepted lead", "fit 1-5", "grounding 0-1", "contact fields 0-4"], (r) => [mark(r), share(r.leads), cpa(r, r.leads), num(r.leads.fit), num(r.leads.grounding, 2), num(r.leads.contact)]),
      t("Drafts, human review", ["model", "accepted (95% range)", "cost/accepted draft", "accuracy 1-5", "relevance 1-5", "tone 1-5"], (r) => [mark(r), share(r.drafts), cpa(r, r.drafts), num(r.drafts.accuracy), num(r.drafts.relevance), num(r.drafts.tone)]),
    );
  }
  return out;
}

export function textTable(head: string[], rows: string[][]) {
  const w = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i]!.length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(w[i]!)).join("  ").trimEnd();
  return [line(head), line(w.map((n) => "-".repeat(n))), ...rows.map(line)].join("\n");
}

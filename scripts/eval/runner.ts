/**
 * Runs every arm over the same eval set, using the app's own research and drafting services on a throwaway
 * in-memory database. Google is a stub that can only answer "which earlier emails exist": it cannot create a draft.
 */
import { randomBytes } from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import { createPgliteDb, type Db } from "@/db";
import * as s from "@/db/schema";
import { saveConnection } from "@/lib/google/tokens";
import type { GoogleApi, MessageMeta } from "@/lib/google/types";
import { setTransport } from "@/lib/llm";
import { fixtureTransport } from "@/lib/llm/fixture";
import type { LlmTransport, Provider } from "@/lib/llm/types";
import { fixtureCheckUrl, liveCheckUrl, type UrlChecker } from "@/lib/links";
import { draftLeadMessages } from "@/lib/services/drafts";
import { researchNextLead } from "@/lib/services/research";
import { Budget, benchTransport, scope, type Scope } from "./bench-transport";
import { expectedChannels, type DraftLead, type EvalItem } from "./evalset";
import { checkLead } from "./grounding";
import type { Arm } from "./models";
import { append, saveManifest, type CallRecord, type Failure, type LeadOutput, type Manifest, type Output, type Trace, type Track } from "./store";

/** Attempts allowed per wanted lead, as in the app (it allows 2 per lead plus 2). */
export const ATTEMPTS_PER_LEAD = 2;

export function evalGoogle(prior: DraftLead["priorContact"]): GoogleApi {
  const no = (name: string) => () => {
    throw new Error(`The eval bench never calls Google (${name})`);
  };
  return {
    authUrl: no("authUrl"),
    exchangeCode: no("exchangeCode"),
    refreshAccessToken: no("refreshAccessToken"),
    getUserEmail: no("getUserEmail"),
    getProfileName: no("getProfileName"),
    revokeToken: no("revokeToken"),
    getMessage: no("getMessage"),
    getThread: no("getThread"),
    createDraft: no("createDraft"),
    getDraft: no("getDraft"),
    createSheet: no("getDraft"),
    writeSheet: no("getDraft"),
    async listEvents() {
      return [];
    },
    async searchMessages(_token, query) {
      if (!query.startsWith("from:")) return [];
      return prior.map((p, i): MessageMeta => ({ id: `prior-${i}`, threadId: `prior-${i}`, from: "", to: [], cc: [], subject: p.subject, date: `${p.date}T09:00:00.000Z`, snippet: "", labelIds: [] }));
    },
  };
}

type Cell = { arm: Arm; item: EvalItem; track: Track };
export type RunDeps = {
  /** Only used when the run is live. Mock runs always use the fixtures (or mockTransport). */
  liveTransportFor?: (p: Provider) => LlmTransport;
  mockTransport?: LlmTransport;
  checkUrl?: UrlChecker;
  log?: (line: string) => void;
};

export async function runEval(dir: string, manifest: Manifest, items: EvalItem[], arms: Arm[], deps: RunDeps = {}, onBudget?: (b: Budget) => void) {
  const live = manifest.mode === "live";
  if (live && !deps.liveTransportFor) throw new Error("A live run needs live transports");
  const log = deps.log ?? (() => {});
  // Only protects throwaway rows in the in-memory database.
  process.env.ENCRYPTION_KEY ||= randomBytes(32).toString("base64");
  // Bench activity must not reach product analytics.
  delete process.env.NEXT_PUBLIC_POSTHOG_KEY;

  const { limits } = manifest;
  const budget = new Budget(limits.maxUsd ?? Infinity, limits.maxUsdPerModel ?? Infinity);
  onBudget?.(budget);
  // One database per model, so the same sender address (which the models see) can be used for every one.
  const dbs = new Map<string, Db>();
  for (const a of arms) dbs.set(a.id, await createPgliteDb());
  const transportFor = live ? deps.liveTransportFor! : () => deps.mockTransport ?? fixtureTransport;
  setTransport(benchTransport({ transportFor, budget, timeoutMs: limits.timeoutMs, mode: manifest.mode }));
  const checkUrl = deps.checkUrl ?? (live ? liveCheckUrl : fixtureCheckUrl);
  const now = () => new Date(`${manifest.today}T09:00:00.000Z`);

  // Models take turns on each item, and the first one rotates, so no model always runs first.
  const cells: Cell[] = items.flatMap((item, i) =>
    manifest.tracks.flatMap((track) => arms.map((_, a) => ({ arm: arms[(a + i) % arms.length]!, item, track }))),
  );
  let crashed: string | null = null;
  const worker = async () => {
    for (let cell = cells.shift(); cell; cell = cells.shift()) {
      const { arm, item, track } = cell;
      const db = dbs.get(arm.id)!;
      const out: { outputs: Output[]; failures: Failure[]; calls: CallRecord[]; traces: Trace[] } = { outputs: [], failures: [], calls: [], traces: [] };
      try {
        if (track === "research") await researchCell(db, cell, limits.maxLeads, { checkUrl, now, budget }, out);
        else await draftCell(db, cell, limits.maxDraftLeads, { now, budget }, out);
      } catch (e) {
        crashed = (e as Error).message;
        out.failures.push({ armId: arm.id, itemId: item.id, track, unit: "-", reason: `Bench error: ${crashed}` });
      }
      append(dir, "calls", out.calls);
      append(dir, "outputs", out.outputs);
      append(dir, "failures", out.failures);
      append(dir, "traces", out.traces);
      const spent = out.calls.reduce((n, c) => n + (c.costUsd ?? 0), 0);
      log(`${item.id} / ${track} / ${arm.id}: ${out.outputs.length} ${track === "research" ? "leads" : "drafts"}, ${out.failures.length} failed, ${out.calls.length} calls, $${spent.toFixed(4)}`);
    }
  };
  try {
    await Promise.all(Array.from({ length: limits.concurrency }, worker));
  } finally {
    setTransport(undefined);
    for (const a of manifest.arms) a.stoppedByBudget = budget.stoppedArms.has(a.id);
    manifest.status = crashed ? "failed" : budget.stopAll ? "interrupted" : budget.stoppedArms.size ? "stopped_budget" : "finished";
    manifest.finishedAt = new Date().toISOString();
    saveManifest(dir, manifest);
  }
  return { budget, manifest };
}

type Out = { outputs: Output[]; failures: Failure[]; calls: CallRecord[]; traces: Trace[] };

async function seedUser(db: Db, { item }: Cell, tag: string) {
  const [user] = await db
    .insert(s.users)
    .values({ email: `${item.id}.${tag}@sender.test`, name: item.sender.name, signature: item.sender.signature })
    .returning();
  const [icp] = await db
    .insert(s.icpVersions)
    .values({ userId: user!.id, version: 1, isCurrent: true, source: "discovery", sections: item.icp })
    .returning();
  return { user: user!, icp: icp! };
}

/** Copies what the app logged (valid reply or not, prompt version) onto the bench's own call records. */
async function reconcile(db: Db, userId: string, calls: CallRecord[]) {
  const logged = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, userId)).orderBy(asc(s.llmCalls.createdAt));
  if (logged.length !== calls.length) throw new Error(`Call log mismatch: the app logged ${logged.length}, the bench saw ${calls.length}`);
  calls.forEach((c, i) => {
    const l = logged[i]!;
    if (l.step !== c.step) throw new Error(`Call log mismatch at ${i}: ${l.step} and ${c.step}`);
    c.promptVersion = l.promptVersion;
    if (c.status === "ok" && !l.ok) {
      c.status = "schema_failed";
      c.error = l.error;
    }
    const prev = calls[i - 1];
    c.isRetry = !!prev && prev.status === "schema_failed" && !prev.isRetry && prev.step === c.step && prev.unit === c.unit;
  });
}

async function researchCell(db: Db, cell: Cell, maxLeads: number, d: { checkUrl: UrlChecker; now: () => Date; budget: Budget }, out: Out) {
  const { arm, item } = cell;
  const { user, icp } = await seedUser(db, cell, "research");
  // The run starts as "running" with the set's own exclusions, so the app does not read a mailbox for them.
  const [run] = await db
    .insert(s.researchRuns)
    .values({
      userId: user.id,
      icpVersionId: icp.id,
      status: "running",
      leadTarget: maxLeads,
      // The bench's own budget is the limit.
      costCapUsd: 99_999,
      startedAt: d.now(),
      context: { excludedCompanies: [...item.exclusions.companies], excludedDomains: [...item.exclusions.domains], rejectionReasons: [...item.exclusions.rejectionReasons] },
    })
    .returning();
  const seen = new Set<string>();
  const calls: CallRecord[] = [];
  try {
    for (let i = 1; i <= maxLeads * ATTEMPTS_PER_LEAD; i++) {
      const unit = `attempt-${i}`;
      const ctx: Scope = { arm, itemId: item.id, track: "research", unit, calls, traces: [] };
      await db.update(s.researchRuns).set({ error: null }).where(eq(s.researchRuns.id, run!.id));
      const { done } = await scope.run(ctx, () => researchNextLead(db, run!.id, { google: evalGoogle([]), checkUrl: d.checkUrl, now: d.now }));
      out.traces.push(...ctx.traces);
      const rows = await db.select().from(s.leads).where(and(eq(s.leads.userId, user.id), eq(s.leads.runId, run!.id)));
      const fresh = rows.find((r) => !seen.has(r.id));
      if (fresh) {
        seen.add(fresh.id);
        const ev = await db.select().from(s.evidence).where(and(eq(s.evidence.userId, user.id), eq(s.evidence.leadId, fresh.id)));
        const lead: LeadOutput["lead"] = {
          company: fresh.company,
          website: fresh.website,
          stakeholderName: fresh.stakeholderName,
          title: fresh.title,
          subPersona: fresh.subPersona,
          email: fresh.email,
          emailSource: fresh.emailSource,
          linkedinUrl: fresh.linkedinUrl,
          reason: fresh.reason,
          reasonGuess: fresh.reasonGuess,
          reasonUrl: fresh.reasonUrl,
          reasonDate: fresh.reasonDate,
          about: fresh.about ?? [],
        };
        out.outputs.push({
          kind: "lead",
          armId: arm.id,
          itemId: item.id,
          unit,
          key: unit,
          lead,
          modelFitScore: fresh.fitScore,
          evidence: ev.map((e) => ({ url: e.url, publishedOn: e.publishedOn, quote: e.quote, kind: e.kind })),
          auto: checkLead(lead, fresh.domain ?? "", ctx.traces),
        });
      } else {
        const after = await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run!.id) });
        out.failures.push({ armId: arm.id, itemId: item.id, track: "research", unit, reason: after?.error ?? "no lead found" });
      }
      if (done || d.budget.stopAll || d.budget.stoppedArms.has(arm.id)) break;
    }
  } finally {
    await reconcile(db, user.id, calls);
    out.calls.push(...calls);
  }
}

async function draftCell(db: Db, cell: Cell, maxDraftLeads: number | null, d: { now: () => Date; budget: Budget }, out: Out) {
  const { arm, item } = cell;
  const { user } = await seedUser(db, cell, "drafts");
  await saveConnection(db, user.id, { accessToken: "eval", expiresAt: new Date("2100-01-01"), scope: "none" }, user.email);
  await db.insert(s.voiceProfiles).values(
    item.voice.mode === "hook"
      ? { userId: user.id, mode: "hook", hookText: item.voice.hookText }
      : { userId: user.id, mode: "learned", notes: item.voice.notes, examples: item.voice.examples },
  );
  await db.insert(s.sequenceSteps).values(item.strategy.map((x) => ({ userId: user.id, ...x })));
  if (item.feedbackNotes.length) await db.insert(s.feedbackNotes).values(item.feedbackNotes.map((text) => ({ userId: user.id, text })));

  const calls: CallRecord[] = [];
  try {
    for (const fixed of item.draftLeads.slice(0, maxDraftLeads ?? undefined)) {
      const unit = fixed.key;
      const followUp = fixed.sent.length > 0;
      const { key: _k, note: _n, evidence, priorContact, sent, ...fields } = fixed;
      void _k;
      void _n;
      const [lead] = await db
        .insert(s.leads)
        .values({ userId: user.id, ...fields, outreachStatus: followUp ? "follow_up_needed" : "not_contacted" })
        .returning();
      await db.insert(s.evidence).values(evidence.map((e) => ({ userId: user.id, leadId: lead!.id, ...e })));
      if (followUp) {
        await db.insert(s.messages).values(
          sent.map((m) => ({
            userId: user.id,
            leadId: lead!.id,
            channel: m.channel,
            stepNumber: 0,
            toEmail: m.channel === "email" ? fixed.email : null,
            subject: m.subject,
            generatedText: m.body,
            status: "sent" as const,
            sentAt: new Date(`${m.sentAt}T09:00:00.000Z`),
          })),
        );
      }
      const ctx: Scope = { arm, itemId: item.id, track: "drafts", unit, calls, traces: [] };
      let error: string | null = null;
      try {
        await scope.run(ctx, () => draftLeadMessages(db, user.id, lead!.id, { google: evalGoogle(priorContact), now: d.now }));
      } catch (e) {
        error = (e as Error).message;
      }
      out.traces.push(...ctx.traces);
      const written = await db
        .select()
        .from(s.messages)
        .where(and(eq(s.messages.userId, user.id), eq(s.messages.leadId, lead!.id), inArray(s.messages.status, ["drafted", "flagged"])));
      for (const m of written) {
        out.outputs.push({
          kind: "draft",
          armId: arm.id,
          itemId: item.id,
          unit,
          key: `${fixed.key}:${m.channel}`,
          leadKey: fixed.key,
          channel: m.channel,
          stepNumber: m.stepNumber,
          subject: m.subject,
          body: m.generatedText,
          auto: { qualityPass: !!m.quality?.pass, qualityReasons: m.quality?.reasons ?? [], rewritten: (m.quality?.attempts ?? 1) > 1 },
        });
      }
      for (const c of expectedChannels(fixed)) {
        if (!written.some((m) => m.channel === c)) out.failures.push({ armId: arm.id, itemId: item.id, track: "drafts", unit, reason: `${c}: ${error ?? "no draft"}` });
      }
      if (d.budget.stopAll || d.budget.stoppedArms.has(arm.id)) break;
    }
  } finally {
    await reconcile(db, user.id, calls);
    out.calls.push(...calls);
  }
}

import { and, desc, eq, gte, isNotNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients, evidence, icpVersions, leads, researchRuns, users } from "@/db/schema";
import { LlmBudgetError, LlmStepError, runStep } from "@/lib/llm";
import { track } from "@/lib/analytics";
import { domainOf, isExternal, normalizeDomain } from "@/lib/domains";
import { providerFor, splitName } from "@/lib/enrichment";
import type { GoogleApi } from "@/lib/google";
import { getAccessToken } from "@/lib/google/tokens";
import { isLinkedIn, normalizeUrl, type UrlChecker } from "@/lib/links";
import type { RunContext } from "@/lib/types";
import { leadResearchPrompt } from "@/prompts/lead-research";
import type { SearchResult } from "@/lib/llm/types";
import { findLinkedIn } from "@/lib/services/linkedin-lookup";
import { splitClaims } from "@/lib/claims";
import { correctReason } from "@/lib/timing";
import { reserveFor, spentOn } from "@/lib/services/run-budget";
import { profilePerson } from "@/lib/services/person-profile";
import { getCurrentIcp } from "@/db/queries/scoped";

export const RUNS_PER_DAY = 3;
export const DEFAULT_COST_CAP_USD = 2;
export const MIN_LEADS = 5;
export const MAX_LEADS = 25;
export const NO_RECENT_SIGNAL_DAYS = 90;
const SEARCHES_PER_LEAD = 10;
/** With money for fewer searches than this, a lead is not worth starting. */
const MIN_SEARCHES_PER_LEAD = 4;

export type ResearchDeps = { google: GoogleApi; checkUrl: UrlChecker; now?: () => Date };

export class RunLimitError extends Error {}
export class NoIcpError extends Error {}

const LeadSchema = z.union([
  z.object({ none: z.literal(true), why: z.string().optional() }),
  z.object({
    company: z.string().min(1),
    website: z.string().min(4),
    stakeholderName: z.string().min(1),
    title: z.string().min(1),
    subPersona: z.string().min(1),
    fitScore: z.coerce.number().int().min(1).max(5),
    reason: z.string().min(1),
    whyItMatters: z.string().nullable().optional(),
    reasonUrl: z.string().url(),
    reasonDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
    linkedinUrl: z.string().nullable().optional(),
    email: z.string().nullable().optional(),
    emailSourceUrl: z.string().nullable().optional(),
    evidence: z
      .array(
        z.object({
          url: z.string(),
          publishedOn: z.string().nullable().optional(),
          quote: z.string().nullable().optional(),
          kind: z.enum(["reason", "company", "stakeholder", "email", "linkedin", "other"]).catch("other"),
        }),
      )
      .default([]),
  }),
]);
type FoundLead = Exclude<z.infer<typeof LeadSchema>, { none: true }>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);
const validDate = (s: string | null | undefined) =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;

/** R1, rate limit: creates a queued run for the current ICP version (I6). */
export async function createRun(db: Db, userId: string, opts: { trigger?: "manual" | "daily"; now?: Date } = {}) {
  const now = opts.now ?? new Date();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new Error("User not found");
  const icp = await getCurrentIcp(db, userId);
  if (!icp) throw new NoIcpError("Save your ICP before finding leads");
  const since = new Date(now.getTime() - 86_400_000);
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(researchRuns)
    .where(and(eq(researchRuns.userId, userId), gte(researchRuns.createdAt, since)))) as [{ n: number }];
  if (n >= RUNS_PER_DAY) throw new RunLimitError(`You can start ${RUNS_PER_DAY} research runs per day`);
  const [run] = await db
    .insert(researchRuns)
    .values({
      userId,
      icpVersionId: icp.id,
      trigger: opts.trigger ?? "manual",
      leadTarget: Math.min(MAX_LEADS, Math.max(MIN_LEADS, user.leadTarget)),
      costCapUsd: DEFAULT_COST_CAP_USD,
      status: "queued",
    })
    .returning();
  return run!;
}

/** R3, R7: exclusions and the last 20 rejection reasons, computed once per run. */
export async function buildRunContext(db: Db, userId: string, deps: ResearchDeps): Promise<RunContext> {
  const user = (await db.query.users.findFirst({ where: eq(users.id, userId) }))!;
  const icp = await getCurrentIcp(db, userId);
  const domains = new Set<string>();
  const companies = new Set<string>();
  const addCompany = (c: string | null | undefined) => c && companies.add(c.trim().toLowerCase());
  const addDomain = (d: string | null | undefined) => {
    const n = normalizeDomain(d);
    if (n) domains.add(n);
  };

  for (const l of icp?.sections.moreLikeThis ?? []) {
    addCompany(l.text);
    addDomain(l.domain);
  }
  for (const c of await db.query.clients.findMany({ where: eq(clients.userId, userId) })) {
    addCompany(c.company);
    addDomain(c.domain);
  }
  for (const l of await db.select({ company: leads.company, domain: leads.domain }).from(leads).where(eq(leads.userId, userId))) {
    addCompany(l.company);
    addDomain(l.domain);
  }
  // Domains the user emailed in the last 90 days.
  try {
    const token = await getAccessToken(db, userId, deps.google);
    const sent = await deps.google.searchMessages(token, "in:sent newer_than:90d", 500);
    const own = domainOf(user.email);
    for (const m of sent) for (const to of [...m.to, ...m.cc]) {
      const d = domainOf(to);
      if (isExternal(d, own)) domains.add(d);
    }
  } catch (e) {
    console.error("Could not read sent mail for exclusions", (e as Error).message);
  }

  const rejected = await db
    .select({ reason: leads.rejectedReason })
    .from(leads)
    .where(and(eq(leads.userId, userId), isNotNull(leads.rejectedReason)))
    .orderBy(desc(leads.updatedAt))
    .limit(20);

  const liked = await db
    .select({ company: leads.company, note: leads.fitNote })
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.fitFeedback, "good")))
    .orderBy(desc(leads.updatedAt))
    .limit(20);

  return {
    excludedDomains: [...domains],
    excludedCompanies: [...companies],
    rejectionReasons: rejected.map((r) => r.reason!).filter(Boolean),
    likedLeads: liked.map((l) => (l.note ? `${l.company}: ${l.note}` : l.company)),
  };
}

async function getRunRow(db: Db, runId: string) {
  const run = await db.query.researchRuns.findFirst({ where: eq(researchRuns.id, runId) });
  if (!run) throw new Error(`Run ${runId} not found`);
  return run;
}

export async function prepareRun(db: Db, runId: string, deps: ResearchDeps) {
  const run = await getRunRow(db, runId);
  if (run.status !== "queued") return;
  const context = await buildRunContext(db, run.userId, deps);
  await db
    .update(researchRuns)
    .set({ status: "running", startedAt: (deps.now ?? (() => new Date()))(), context })
    .where(eq(researchRuns.id, runId));
}

async function finish(db: Db, runId: string, status: "completed" | "stopped_cost_cap" | "failed", error?: string) {
  const [run] = await db
    .update(researchRuns)
    .set({ status, finishedAt: new Date(), error: error ?? null })
    .where(eq(researchRuns.id, runId))
    .returning();
  await track(db, run!.userId, "run_completed", {
    runId,
    status,
    leads: run!.leadsCompleted,
    costUsd: run!.costUsd,
    trigger: run!.trigger,
  });
}

/**
 * Researches one lead (one LLM call with web search) and stores it if it passes validation.
 * Returns done=true when the run has finished for any reason.
 */
export async function researchNextLead(db: Db, runId: string, deps: ResearchDeps): Promise<{ done: boolean }> {
  const run = await getRunRow(db, runId);
  if (run.status !== "running") return { done: true };
  if (run.leadsCompleted >= run.leadTarget) {
    await finish(db, runId, "completed");
    return { done: true };
  }
  const reserve = await reserveFor(db, run.userId, runId);
  const spent = await spentOn(db, run.userId, runId);
  if (spent + reserve.lead > run.costCapUsd) {
    // Keep the last reason a lead was skipped, so a run that found nothing says why.
    const why = run.error ?? (run.attempts === 0 ? "The cost cap is below the expected cost of one lead" : undefined);
    await finish(db, runId, "stopped_cost_cap", run.leadsCompleted === 0 ? why : undefined);
    return { done: true };
  }
  if (run.attempts >= run.leadTarget * 2 + 2) {
    await finish(db, runId, "completed", "Stopped after too many leads failed validation");
    return { done: true };
  }
  const now = (deps.now ?? (() => new Date()))();
  const ctx = run.context ?? { excludedDomains: [], excludedCompanies: [], rejectionReasons: [] };
  const icp = run.icpVersionId
    ? await db.query.icpVersions.findFirst({
        where: and(eq(icpVersions.userId, run.userId), eq(icpVersions.id, run.icpVersionId)),
      })
    : await getCurrentIcp(db, run.userId);
  const found = await db
    .select({ company: leads.company })
    .from(leads)
    .where(and(eq(leads.userId, run.userId), eq(leads.runId, runId)));

  let stored = false;
  let skipNote: string | null = null;
  try {
    const res = await runStep(db, {
      userId: run.userId,
      runId,
      prompt: leadResearchPrompt,
      vars: {
        today: isoDate(now),
        icp: icp!.sections,
        excludedCompanies: ctx.excludedCompanies.slice(0, 300),
        excludedDomains: ctx.excludedDomains.slice(0, 500),
        foundThisRun: found.map((f) => f.company),
        rejectionReasons: ctx.rejectionReasons,
        likedLeads: ctx.likedLeads ?? [],
        searchBudget: SEARCHES_PER_LEAD,
      },
      schema: LeadSchema,
      tier: "sonnet",
      maxTokens: 6000,
      webSearch: { maxUses: SEARCHES_PER_LEAD, minUses: MIN_SEARCHES_PER_LEAD },
      // The lead is dropped without its LinkedIn lookup, so that money is kept back.
      budgetUsd: run.costCapUsd - spent - reserve.linkedin_lookup,
    });
    if ("none" in res.data) {
      skipNote = res.data.why ?? "no lead found";
    } else {
      const outcome = await storeLead(db, run, res.data, res.response.searchResults, ctx, deps, now, {
        leftUsd: run.costCapUsd - spent - res.costUsd,
        profileUsd: reserve.person_profile,
      });
      if (outcome.ok) stored = true;
      else {
        skipNote = outcome.why;
        ctx.excludedCompanies.push(res.data.company.toLowerCase());
      }
    }
  } catch (e) {
    if (!(e instanceof LlmStepError)) throw e;
    if (e instanceof LlmBudgetError) {
      await finish(db, runId, "stopped_cost_cap", run.leadsCompleted === 0 ? (run.error ?? e.message) : undefined);
      return { done: true };
    }
    skipNote = e.message;
  }

  await db
    .update(researchRuns)
    .set({
      attempts: sql`${researchRuns.attempts} + 1`,
      ...(stored ? { leadsCompleted: sql`${researchRuns.leadsCompleted} + 1` } : {}),
      costUsd: await spentOn(db, run.userId, runId),
      context: ctx,
      ...(skipNote ? { error: skipNote.slice(0, 500) } : {}),
    })
    .where(eq(researchRuns.id, runId));

  const after = await getRunRow(db, runId);
  if (after.leadsCompleted >= after.leadTarget) {
    await finish(db, runId, "completed");
    return { done: true };
  }
  return { done: false };
}

/** Validates a researched lead against the guardrails, enriches the email, and stores it. */
async function storeLead(
  db: Db,
  run: typeof researchRuns.$inferSelect,
  lead: FoundLead,
  searchResults: SearchResult[],
  ctx: RunContext,
  deps: ResearchDeps,
  now: Date,
  budget: { leftUsd: number; profileUsd: number },
): Promise<({ ok: true } | { ok: false; why: string }) & { costUsd: number }> {
  const seen = new Set(searchResults.map((r) => normalizeUrl(r.url)));
  const fromSearch = (u: string | null | undefined) => !!u && seen.has(normalizeUrl(u));

  // R3: exclusions, checked again here whatever the model returned.
  const domain = normalizeDomain(lead.website);
  if (!domain) return { ok: false, why: `no usable website for ${lead.company}`, costUsd: 0 };
  const companyKey = lead.company.trim().toLowerCase();
  if (ctx.excludedDomains.includes(domain) || ctx.excludedCompanies.includes(companyKey)) {
    return { ok: false, why: `${lead.company} is excluded`, costUsd: 0 };
  }
  const dup = await db.query.leads.findFirst({
    where: and(eq(leads.userId, run.userId), sql`(lower(${leads.company}) = ${companyKey} or ${leads.domain} = ${domain})`),
  });
  if (dup) return { ok: false, why: `${lead.company} is already a lead`, costUsd: 0 };

  // Each claim needs a URL from the search results; the reason link must resolve.
  const evidenceRows = lead.evidence.filter((e) => fromSearch(e.url));
  const reasonCandidates = [lead.reasonUrl, ...evidenceRows.filter((e) => e.kind === "reason").map((e) => e.url)];
  let reasonUrl: string | null = null;
  for (const u of reasonCandidates) {
    if (!fromSearch(u) || isLinkedIn(u)) continue;
    if (await deps.checkUrl(u)) {
      reasonUrl = u;
      break;
    }
  }
  if (!reasonUrl) return { ok: false, why: `no reachable source for the reason at ${lead.company}`, costUsd: 0 };
  const reasonDate =
    reasonUrl === lead.reasonUrl
      ? validDate(lead.reasonDate)
      : validDate(evidenceRows.find((e) => e.url === reasonUrl)?.publishedOn);

  // The reason is what the source reported. Conclusions are kept apart, and a lead with nothing but conclusions is dropped.
  const quoteAt = (u: string) => evidenceRows.find((e) => normalizeUrl(e.url) === normalizeUrl(u) && e.quote?.trim())?.quote?.trim() ?? null;
  const quotes = evidenceRows.map((e) => e.quote ?? "");
  const claims = splitClaims(correctReason(lead.reason.trim(), isoDate(now), quotes));
  const reason = claims.fact ?? quoteAt(reasonUrl);
  if (!reason) return { ok: false, why: `the reason for ${lead.company} was a guess, with nothing quoted from its source`, costUsd: 0 };
  const reasonGuess = [claims.guess, lead.whyItMatters?.trim()].filter(Boolean).join(" ") || null;

  // R5: every lead needs a LinkedIn profile, so look for it before spending more on the lead.
  const person = { name: lead.stakeholderName.trim(), title: lead.title.trim(), company: lead.company.trim(), domain };
  const lookup = await findLinkedIn(db, { userId: run.userId, runId: run.id, today: isoDate(now) }, person, searchResults, budget.leftUsd);
  let costUsd = lookup.costUsd;
  let linkedinUrl = lookup.hit?.linkedinUrl ?? null;
  let linkedinSource = lookup.hit?.linkedinSource ?? null;
  const replaced = lookup.hit?.replaced ?? false;
  const stakeholderName = lookup.hit?.name ?? person.name;
  const title = lookup.hit?.title ?? person.title;

  // R4: email only with its source. Public page first, then the user's enrichment provider.
  let email: string | null = null;
  let emailSource: string | null = null;
  // An address printed for the person research named does not belong to their replacement.
  if (!replaced && lead.email && EMAIL_RE.test(lead.email) && fromSearch(lead.emailSourceUrl) && !isLinkedIn(lead.emailSourceUrl!)) {
    email = lead.email.toLowerCase();
    emailSource = lead.emailSourceUrl!;
  }
  if (!email || !linkedinUrl) {
    const user = (await db.query.users.findFirst({ where: eq(users.id, run.userId) }))!;
    const provider = await providerFor(user);
    const name = splitName(stakeholderName);
    if (provider && name) {
      try {
        const hit = await provider.findEmail({ ...name, domain, company: lead.company });
        if (!email && hit?.email && EMAIL_RE.test(hit.email)) {
          email = hit.email;
          emailSource = hit.source;
        }
        // R5: the provider's LinkedIn URL is the second source, used when search found none.
        if (!linkedinUrl && hit?.linkedinUrl && /linkedin\.com\/in\//i.test(hit.linkedinUrl)) {
          linkedinUrl = hit.linkedinUrl;
          linkedinSource = hit.source;
        }
      } catch (e) {
        console.error("Email lookup failed", (e as Error).message);
      }
    }
  }
  if (!linkedinUrl) return { ok: false, why: `no LinkedIn profile found for ${person.name} at ${person.company}`, costUsd };

  // R2: a short About from public pages, left out when it would not fit under the run's cost cap.
  const left = budget.leftUsd - costUsd;
  const profile = left < budget.profileUsd ? { about: [], costUsd: 0 } : await profilePerson(
    db,
    { userId: run.userId, runId: run.id, today: isoDate(now) },
    { ...person, name: stakeholderName, title },
    searchResults,
    evidenceRows.filter((e) => e.kind === "stakeholder" || e.kind === "reason").map((e) => ({ url: e.url, quote: e.quote ?? null })),
    left,
  );
  costUsd += profile.costUsd;

  // R6
  const cutoff = new Date(now.getTime() - NO_RECENT_SIGNAL_DAYS * 86_400_000);
  const noRecentSignal = !reasonDate || new Date(reasonDate) < cutoff;

  const website = /^https?:\/\//.test(lead.website) ? lead.website : `https://${domain}`;
  await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(leads)
      .values({
        userId: run.userId,
        runId: run.id,
        company: lead.company.trim(),
        domain,
        website,
        stakeholderName,
        title,
        email,
        emailSource,
        linkedinUrl,
        linkedinSource,
        about: profile.about,
        reason,
        reasonGuess,
        reasonUrl,
        reasonDate,
        subPersona: lead.subPersona.trim(),
        fitScore: lead.fitScore,
        noRecentSignal,
      })
      .returning();
    // Pages about the person research first named say nothing about their replacement.
    const rows = evidenceRows.filter((e) => !replaced || e.kind !== "stakeholder").map((e) => ({
      userId: run.userId,
      leadId: row!.id,
      url: e.url,
      publishedOn: validDate(e.publishedOn),
      quote: e.quote ?? null,
      kind: e.kind,
    }));
    if (!rows.some((r) => normalizeUrl(r.url) === normalizeUrl(reasonUrl!))) {
      rows.unshift({ userId: run.userId, leadId: row!.id, url: reasonUrl!, publishedOn: reasonDate, quote: null, kind: "reason" });
    }
    // R2: sourced About lines are evidence too, so drafts may use them and the quality check can verify them.
    for (const line of profile.about) {
      if (line.guess || !line.url || rows.some((r) => normalizeUrl(r.url) === normalizeUrl(line.url!))) continue;
      rows.push({ userId: run.userId, leadId: row!.id, url: line.url, publishedOn: line.date, quote: line.text, kind: "stakeholder" });
    }
    if (email && emailSource && emailSource.startsWith("http") && !rows.some((r) => r.url === emailSource)) {
      rows.push({ userId: run.userId, leadId: row!.id, url: emailSource, publishedOn: null, quote: email, kind: "email" });
    }
    if (!rows.some((r) => normalizeUrl(r.url) === normalizeUrl(linkedinUrl!))) {
      rows.push({ userId: run.userId, leadId: row!.id, url: linkedinUrl!, publishedOn: null, quote: `${stakeholderName}, ${title}`, kind: "linkedin" });
    }
    await tx.insert(evidence).values(rows);
  });
  ctx.excludedDomains.push(domain);
  ctx.excludedCompanies.push(companyKey);
  return { ok: true, costUsd };
}

/** Runs a whole research job in one process (inline mode and tests). Inngest runs the same steps durably. */
export async function executeRun(db: Db, runId: string, deps: ResearchDeps) {
  try {
    await prepareRun(db, runId, deps);
    for (let i = 0; i < MAX_LEADS * 3; i++) {
      const { done } = await researchNextLead(db, runId, deps);
      if (done) break;
    }
  } catch (e) {
    await finish(db, runId, "failed", (e as Error).message.slice(0, 500));
    throw e;
  }
}

/** R7: the user rejects a lead with a reason. */
export async function rejectLead(db: Db, userId: string, leadId: string, reason: string) {
  const text = reason.trim();
  if (!text) throw new Error("Give a reason so the next run can learn from it");
  const [row] = await db
    .update(leads)
    .set({ outreachStatus: "rejected", rejectedReason: text.slice(0, 500), nextTouchAt: null, fitFeedback: "bad", fitNote: text.slice(0, 500) })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId)))
    .returning();
  if (!row) throw new Error("Lead not found");
  await track(db, userId, "lead_rejected", { leadId, reason: text.slice(0, 200) });
  return row;
}

/** The user liked this lead. Its company and note go into later runs as an example to find more of. */
export async function likeLead(db: Db, userId: string, leadId: string, note: string) {
  const text = note.trim().slice(0, 500) || null;
  const [row] = await db
    .update(leads)
    .set({ fitFeedback: "good", fitNote: text })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId)))
    .returning();
  if (!row) throw new Error("Lead not found");
  await track(db, userId, "lead_liked", { leadId, note: text?.slice(0, 200) ?? null });
  return row;
}

export function listRuns(db: Db, userId: string) {
  return db.query.researchRuns.findMany({
    where: eq(researchRuns.userId, userId),
    orderBy: desc(researchRuns.createdAt),
    limit: 20,
  });
}

export async function runsToday(db: Db, userId: string, now = new Date()) {
  const [{ n }] = (await db
    .select({ n: sql<number>`count(*)::int` })
    .from(researchRuns)
    .where(and(eq(researchRuns.userId, userId), gte(researchRuns.createdAt, new Date(now.getTime() - 86_400_000))))) as [
    { n: number },
  ];
  return n;
}

import { and, desc, eq, gt, gte, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients, evidence, icpVersions, leads, researchRuns, users } from "@/db/schema";
import { LlmBudgetError, LlmStepError, runStep } from "@/lib/llm";
import { track } from "@/lib/analytics";
import { domainOf, isExternal, normalizeDomain } from "@/lib/domains";
import { providerFor, splitName } from "@/lib/enrichment";
import type { GoogleApi } from "@/lib/google";
import { getAccessToken, GoogleNotConnectedError } from "@/lib/google/tokens";
import { isLinkedIn, normalizeUrl, type UrlChecker } from "@/lib/links";
import type { ClientForResearch, IcpSections, RunContext } from "@/lib/types";
import { leadResearchPrompt, type LeadResearchVars } from "@/prompts/lead-research";
import type { SearchResult } from "@/lib/llm/types";
import { findLinkedIn, type Person } from "@/lib/services/linkedin-lookup";
import { splitClaims } from "@/lib/claims";
import { correctReason } from "@/lib/timing";
import { reserveFor, spentOn, type Reserve } from "@/lib/services/run-budget";
import { clientList, forResearch } from "@/lib/services/clients";
import { companyKey } from "@/lib/services/connections";
import { tidy } from "@/lib/services/company-profile";
import { profilePerson } from "@/lib/services/person-profile";
import { getCurrentIcp } from "@/db/queries/scoped";

export const RUNS_PER_DAY = 3;
/** A run ends once this many searches, and every one so far, could not reach the model. */
const BROKEN_SEARCHES = 3;
export const DEFAULT_COST_CAP_USD = 2;
export const MIN_LEADS = 5;
export const MAX_LEADS = 25;
export const NO_RECENT_SIGNAL_DAYS = 90;
const SEARCHES_PER_LEAD = 10;
/** With money for fewer searches than this, a lead is not worth starting. */
const MIN_SEARCHES_PER_LEAD = 4;
/** Leads researched side by side. */
export const LEADS_AT_ONCE = 4;
/** One wave is one job step, and the server ends a step after 300 seconds. A lead that takes longer than this is left. */
const WAVE_MS = 240_000;
/** More than a run can need: every wave makes at least one attempt, and those are limited. */
export const MAX_WAVES = MAX_LEADS * 3;
/** Clients shown to the model in one search. */
const CLIENTS_IN_PROMPT = 40;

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

/** The runs that count towards RUNS_PER_DAY. One that failed on our side, found nothing and cost next to nothing does not. */
export const countedRuns = (userId: string, since: Date) =>
  and(
    eq(researchRuns.userId, userId),
    gte(researchRuns.createdAt, since),
    or(ne(researchRuns.status, "failed"), gt(researchRuns.leadsCompleted, 0), gte(researchRuns.costUsd, 0.05)),
  );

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
    .where(countedRuns(userId, since))) as [{ n: number }];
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

/**
 * The client list in the order the searches follow it: one of each standing in turn (working with, in talks, before,
 * example), the ones we can describe first, and starting where the last run stopped, so every client gets its turn.
 */
export function inTurn(list: ClientForResearch[], start: number): ClientForResearch[] {
  const groups = new Map<string, ClientForResearch[]>();
  for (const c of [...list].sort((a, b) => Number(!a.about) - Number(!b.about))) groups.set(c.relation, [...(groups.get(c.relation) ?? []), c]);
  const byStanding = [...new Set(list.map((c) => c.relation))].map((r) => groups.get(r)!);
  const out: ClientForResearch[] = [];
  for (let i = 0; out.length < list.length; i++) for (const g of byStanding) if (g[i]) out.push(g[i]!);
  const from = list.length ? start % list.length : 0;
  return [...out.slice(from), ...out.slice(0, from)];
}

/** R3, R7: exclusions, the client list and the last 20 rejection reasons, computed once per run. */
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
    // Connecting Google is optional, so having no mailbox to read is not an error.
    if (!(e instanceof GoogleNotConnectedError)) console.error("Could not read sent mail for exclusions", (e as Error).message);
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

  const [before] = await db
    .select({ n: sql<number>`coalesce(sum(${researchRuns.attempts}), 0)::int` })
    .from(researchRuns)
    .where(eq(researchRuns.userId, userId));

  return {
    excludedDomains: [...domains],
    excludedCompanies: [...companies],
    rejectionReasons: rejected.map((r) => r.reason!).filter(Boolean),
    likedLeads: liked.map((l) => (l.note ? `${l.company}: ${l.note}` : l.company)),
    clients: inTurn(forResearch(await clientList(db, userId)), before?.n ?? 0),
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

type Run = typeof researchRuns.$inferSelect;
/** `over` is set when the wave ends without a search: it must not spend or store anything after that. */
type Wave = { over: boolean };
type Search = { run: Run; ctx: RunContext; icp: IcpSections; found: string[]; reserve: Reserve; now: Date; wave: Wave };
/** `refused`: the money it was given does not cover its first call, so nothing was sent. */
type Outcome = { refused: LlmBudgetError | null };

export type WaveHooks = {
  /** Called when a lead is stored. The wave waits for it, next to the lookup about the person. */
  onStored?: (leadId: string) => Promise<unknown>;
  /** Called when all of that is done, so drafts can use it. The wave goes on. */
  onReady?: (leadId: string) => void;
};

/** One LLM call with web search, then the checks and lookups for the lead it found. Counts itself as one attempt. */
async function searchOne(
  db: Db,
  s: Search,
  deps: ResearchDeps,
  my: { shareUsd: number; lookLike: ClientForResearch | null; sideBySide: LeadResearchVars["sideBySide"] },
  hooks: WaveHooks,
): Promise<Outcome> {
  const { run, ctx, reserve } = s;
  let stored: StoredLead | null = null;
  let results: SearchResult[] = [];
  let skipNote: string | null = null;
  try {
    const res = await runStep(db, {
      userId: run.userId,
      runId: run.id,
      prompt: leadResearchPrompt,
      vars: {
        today: isoDate(s.now),
        icp: s.icp,
        excludedCompanies: ctx.excludedCompanies.slice(0, 300),
        excludedDomains: ctx.excludedDomains.slice(0, 500),
        foundThisRun: s.found,
        rejectionReasons: ctx.rejectionReasons,
        likedLeads: ctx.likedLeads ?? [],
        clients: (ctx.clients ?? []).slice(0, CLIENTS_IN_PROMPT),
        lookLike: my.lookLike,
        sideBySide: my.sideBySide,
        searchBudget: SEARCHES_PER_LEAD,
      },
      schema: LeadSchema,
      tier: "sonnet",
      maxTokens: 6000,
      webSearch: { maxUses: SEARCHES_PER_LEAD, minUses: MIN_SEARCHES_PER_LEAD },
      // The lead is dropped without its LinkedIn lookup, so that money is kept back.
      budgetUsd: my.shareUsd - reserve.linkedin_lookup,
    });
    if ("none" in res.data) {
      skipNote = res.data.why ?? "no lead found";
    } else {
      results = res.response.searchResults;
      const outcome = await storeLead(db, run, res.data, results, ctx, deps, s.now, my.shareUsd - res.costUsd, s.wave);
      if (outcome.ok) stored = outcome;
      else skipNote = outcome.why;
    }
  } catch (e) {
    if (e instanceof LlmBudgetError) return { refused: e };
    if (!(e instanceof LlmStepError)) throw e;
    skipNote = e.message;
    // With a cause, the model could not be reached. Without one it answered, but not in a usable form.
    if (e.cause) ctx.brokenSearches = (ctx.brokenSearches ?? 0) + 1;
  }
  // The wave has counted a search it left behind. One that stored its lead at the last moment still counts it here.
  if (s.wave.over && !stored) return { refused: null };
  await db
    .update(researchRuns)
    .set({
      attempts: sql`${researchRuns.attempts} + 1`,
      ...(stored ? { leadsCompleted: sql`${researchRuns.leadsCompleted} + 1` } : {}),
      costUsd: await spentOn(db, run.userId, run.id),
      context: ctx,
      ...(skipNote ? { error: skipNote.slice(0, 500) } : {}),
    })
    .where(eq(researchRuns.id, run.id));
  if (stored) {
    // Left out when it would not fit under the run's cost cap.
    const about = !s.wave.over && stored.leftUsd >= reserve.person_profile;
    await Promise.all([about && addAbout(db, run, stored, results, s.now), hooks.onStored?.(stored.leadId)]);
    hooks.onReady?.(stored.leadId);
  }
  return { refused: null };
}

/**
 * Researches up to `width` leads side by side and stores the ones that pass validation. Each search looks for a company
 * like another client, and gets an equal share of the money that is left, so together they stay under the cost cap.
 * Returns done=true when the run has finished for any reason.
 */
export async function researchWave(
  db: Db,
  runId: string,
  deps: ResearchDeps,
  width = LEADS_AT_ONCE,
  hooks: WaveHooks = {},
): Promise<{ done: boolean }> {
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
  const triesLeft = run.leadTarget * 2 + 2 - run.attempts;
  if (triesLeft <= 0) {
    await finish(db, runId, "completed", "Stopped after too many leads failed validation");
    return { done: true };
  }
  const icp = run.icpVersionId
    ? await db.query.icpVersions.findFirst({
        where: and(eq(icpVersions.userId, run.userId), eq(icpVersions.id, run.icpVersionId)),
      })
    : await getCurrentIcp(db, run.userId);
  const found = await db
    .select({ company: leads.company })
    .from(leads)
    .where(and(eq(leads.userId, run.userId), eq(leads.runId, runId)));
  const wave: Wave = { over: false };
  const s: Search = {
    run,
    // Shared by the searches of a wave: a company one of them has taken is excluded for the others from then on.
    ctx: run.context ?? { excludedDomains: [], excludedCompanies: [], rejectionReasons: [] },
    icp: icp!.sections,
    found: found.map((f) => f.company),
    reserve,
    now: (deps.now ?? (() => new Date()))(),
    wave,
  };
  const left = run.costCapUsd - spent;
  const turn = <T,>(list: T[], i: number): T | null => (width > 1 && list.length ? list[(run.attempts + i) % list.length]! : null);

  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"late">((resolve) => {
    timer = setTimeout(() => {
      wave.over = true;
      resolve("late");
    }, WAVE_MS);
  });
  const go = (n: number) =>
    Promise.allSettled(
      Array.from({ length: n }, (_, i) => {
        const my = {
          shareUsd: left / n,
          lookLike: turn(s.ctx.clients ?? [], i),
          sideBySide: n > 1 ? { search: i + 1, of: n, startFrom: turn(s.icp.whyNowSignals, i)?.text ?? null } : null,
        };
        return Promise.race([searchOne(db, s, deps, my, hooks), late]);
      }),
    );
  // Every search ends before anything is decided about the run. When a share is too small for a first call, all are
  // refused before anything is sent, and fewer searches get more each.
  let ended: Awaited<ReturnType<typeof go>> = [];
  let refused: LlmBudgetError | null = null;
  for (let n = Math.max(1, Math.min(width, run.leadTarget - run.leadsCompleted, triesLeft, Math.floor(left / reserve.lead))); n > 0; n--) {
    ended = await go(n);
    const refusals = ended.map((r) => (r.status === "fulfilled" && r.value !== "late" ? r.value.refused : null));
    refused = refusals.every(Boolean) ? refusals[0]! : null;
    if (!refused) break;
  }
  clearTimeout(timer);
  const broken = ended.find((r) => r.status === "rejected");
  if (broken) throw broken.reason;
  if (refused) {
    await finish(db, runId, "stopped_cost_cap", run.leadsCompleted === 0 ? (run.error ?? refused.message) : undefined);
    return { done: true };
  }

  const leftBehind = ended.filter((r) => r.status === "fulfilled" && r.value === "late").length;
  const [after] = await db
    .update(researchRuns)
    .set({
      costUsd: await spentOn(db, run.userId, runId),
      context: s.ctx,
      ...(leftBehind ? { attempts: sql`${researchRuns.attempts} + ${leftBehind}`, error: "A search took too long and was stopped" } : {}),
    })
    .where(eq(researchRuns.id, runId))
    .returning();
  if (after!.leadsCompleted >= after!.leadTarget) {
    await finish(db, runId, "completed");
    return { done: true };
  }
  // No company was looked at so far, so the user's profile is not the reason and more tries would not help.
  if (after!.attempts >= BROKEN_SEARCHES && !after!.leadsCompleted && (s.ctx.brokenSearches ?? 0) >= after!.attempts) {
    await finish(db, runId, "failed", after!.error ?? undefined);
    return { done: true };
  }
  return { done: false };
}

/** One lead at a time, for scripts and evals that look at every attempt. */
export const researchNextLead = (db: Db, runId: string, deps: ResearchDeps) => researchWave(db, runId, deps, 1);

type StoredLead = { leadId: string; person: Person; knownPages: { url: string; quote: string | null }[]; leftUsd: number };

/** Validates a researched lead against the guardrails, enriches the email, and stores it. */
async function storeLead(
  db: Db,
  run: typeof researchRuns.$inferSelect,
  lead: FoundLead,
  searchResults: SearchResult[],
  ctx: RunContext,
  deps: ResearchDeps,
  now: Date,
  budgetUsd: number,
  wave: Wave,
): Promise<({ ok: true } & StoredLead) | { ok: false; why: string }> {
  const seen = new Set(searchResults.map((r) => normalizeUrl(r.url)));
  const fromSearch = (u: string | null | undefined) => !!u && seen.has(normalizeUrl(u));

  // R3: exclusions, checked again here whatever the model returned.
  const domain = normalizeDomain(lead.website);
  const name = lead.company.trim().toLowerCase();
  const key = companyKey(name);
  const excluded = (!!domain && ctx.excludedDomains.includes(domain)) || ctx.excludedCompanies.some((c) => c === name || (!!key && companyKey(c) === key));
  if (excluded) return { ok: false, why: `${lead.company} is excluded` };
  // Taken before the first wait, so two searches side by side never go on with the same company.
  ctx.excludedCompanies.push(name);
  if (!domain) return { ok: false, why: `no usable website for ${lead.company}` };
  ctx.excludedDomains.push(domain);
  const sameCompany = and(eq(leads.userId, run.userId), sql`(lower(${leads.company}) = ${name} or ${leads.domain} = ${domain})`);
  const alreadyLead = { ok: false as const, why: `${lead.company} is already a lead` };
  if (await db.query.leads.findFirst({ where: sameCompany, columns: { id: true } })) return alreadyLead;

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
  if (!reasonUrl) return { ok: false, why: `no reachable source for the reason at ${lead.company}` };
  const reasonDate =
    reasonUrl === lead.reasonUrl
      ? validDate(lead.reasonDate)
      : validDate(evidenceRows.find((e) => e.url === reasonUrl)?.publishedOn);

  // The reason is what the source reported. Conclusions are kept apart, and a lead with nothing but conclusions is dropped.
  const quoteAt = (u: string) => evidenceRows.find((e) => normalizeUrl(e.url) === normalizeUrl(u) && e.quote?.trim())?.quote?.trim() ?? null;
  const quotes = evidenceRows.map((e) => e.quote ?? "");
  const claims = splitClaims(correctReason(tidy(lead.reason), isoDate(now), quotes));
  const reason = claims.fact ?? quoteAt(reasonUrl);
  if (!reason) return { ok: false, why: `the reason for ${lead.company} was a guess, with nothing quoted from its source` };
  const reasonGuess = [claims.guess, tidy(lead.whyItMatters)].filter(Boolean).join(" ") || null;

  const tooLate = { ok: false as const, why: `${lead.company} took too long to check` };
  if (wave.over) return tooLate;
  // R5: every lead needs a LinkedIn profile, so look for it before spending more on the lead.
  const person = { name: lead.stakeholderName.trim(), title: lead.title.trim(), company: lead.company.trim(), domain };
  const lookup = await findLinkedIn(db, { userId: run.userId, runId: run.id, today: isoDate(now) }, person, searchResults, budgetUsd);
  let linkedinUrl = lookup.hit?.linkedinUrl ?? null;
  let linkedinSource = lookup.hit?.linkedinSource ?? null;
  const replaced = lookup.hit?.replaced ?? false;
  const stakeholderName = lookup.hit?.name ?? person.name;
  const title = tidy(lookup.hit?.title ?? person.title);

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
  if (!linkedinUrl) return { ok: false, why: `no LinkedIn profile found for ${person.name} at ${person.company}` };

  // R6
  const cutoff = new Date(now.getTime() - NO_RECENT_SIGNAL_DAYS * 86_400_000);
  const noRecentSignal = !reasonDate || new Date(reasonDate) < cutoff;

  const website = /^https?:\/\//.test(lead.website) ? lead.website : `https://${domain}`;
  if (wave.over) return tooLate;
  const leadId = await db.transaction(async (tx) => {
    // Another run of the same user may have stored this company since the first look. One lead is stored at a time.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, run.userId)).for("no key update");
    if (await tx.query.leads.findFirst({ where: sameCompany, columns: { id: true } })) return null;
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
    if (email && emailSource && emailSource.startsWith("http") && !rows.some((r) => r.url === emailSource)) {
      rows.push({ userId: run.userId, leadId: row!.id, url: emailSource, publishedOn: null, quote: email, kind: "email" });
    }
    if (!rows.some((r) => normalizeUrl(r.url) === normalizeUrl(linkedinUrl!))) {
      rows.push({ userId: run.userId, leadId: row!.id, url: linkedinUrl!, publishedOn: null, quote: `${stakeholderName}, ${title}`, kind: "linkedin" });
    }
    await tx.insert(evidence).values(rows);
    return row!.id;
  });
  if (!leadId) return alreadyLead;
  return {
    ok: true,
    leadId,
    person: { ...person, name: stakeholderName, title },
    knownPages: evidenceRows.filter((e) => e.kind === "stakeholder" || e.kind === "reason").map((e) => ({ url: e.url, quote: e.quote ?? null })),
    leftUsd: budgetUsd - lookup.costUsd,
  };
}

/** R2: a short About from public pages. It takes a while, so the lead is on the user's page by then without it. */
async function addAbout(db: Db, run: Run, lead: StoredLead, searchResults: SearchResult[], now: Date) {
  const { about } = await profilePerson(db, { userId: run.userId, runId: run.id, today: isoDate(now) }, lead.person, searchResults, lead.knownPages, lead.leftUsd);
  await db.update(leads).set({ about }).where(and(eq(leads.userId, run.userId), eq(leads.id, lead.leadId)));
  // Sourced lines are evidence too, so drafts may use them and the quality check can verify them.
  const known = await db.select({ url: evidence.url }).from(evidence).where(and(eq(evidence.userId, run.userId), eq(evidence.leadId, lead.leadId)));
  const seen = new Set(known.map((e) => normalizeUrl(e.url)));
  const rows = about.flatMap((line) => {
    if (line.guess || !line.url || seen.has(normalizeUrl(line.url))) return [];
    seen.add(normalizeUrl(line.url));
    return [{ userId: run.userId, leadId: lead.leadId, url: line.url, publishedOn: line.date, quote: line.text, kind: "stakeholder" as const }];
  });
  if (rows.length) await db.insert(evidence).values(rows);
}

export const failRun = (db: Db, runId: string, why: string) => finish(db, runId, "failed", why.slice(0, 500));

/** Runs a whole research job in one process (inline mode and tests). Inngest runs the same waves durably. */
export async function executeRun(db: Db, runId: string, deps: ResearchDeps, hooks: WaveHooks = {}) {
  try {
    await prepareRun(db, runId, deps);
    for (let i = 0; i < MAX_WAVES; i++) {
      const { done } = await researchWave(db, runId, deps, LEADS_AT_ONCE, hooks);
      if (done) break;
    }
  } catch (e) {
    await failRun(db, runId, (e as Error).message);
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

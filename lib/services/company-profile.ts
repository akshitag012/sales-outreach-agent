/**
 * What each lead's company does, for the Outreach AI page. Read from the company's own website, or from a web search
 * when the site cannot be read. Runs in the background: after a research run, and for older leads when the page is opened.
 */
import { and, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { leads, llmCalls } from "@/db/schema";
import { normalizeDomain } from "@/lib/domains";
import { isLinkedIn, normalizeUrl, type PageReader, type PageText } from "@/lib/links";
import { LlmStepError, runStep } from "@/lib/llm";
import { SIGNALS, type Signal } from "@/lib/signals";
import type { CompanyProfile } from "@/lib/types";
import { clientMatchPrompt } from "@/prompts/client-match";
import { companyProfilePrompt } from "@/prompts/company-profile";
import { reasonForLog } from "@/lib/log";

/** The most one lookup may cost. */
const LOOKUP_CAP_USD = 0.1;
/** What lookups, and comparing leads with the client list, may cost one user in a day. Leads left over are done on the next days. */
export const COMPANY_USD_PER_DAY = 1;
/** Leads claimed at a time. */
export const COMPANIES_AT_ONCE = 20;
const TOGETHER = 5;
/** A claim this old belongs to a job that died. */
export const CLAIM_MINUTES = 10;
const RETRY_DAYS = 7;
const SEARCHES = 2;
/** Shorter than this, a page is a loading screen or a cookie notice. */
const ENOUGH_TEXT = 200;
const PAGE_CHARS = 5000;

const Reply = z.object({
  short: z.string().nullish(),
  summary: z.string().nullish(),
  industry: z.string().nullish(),
  size: z.string().nullish(),
  place: z.string().nullish(),
  url: z.string().nullish(),
  // An unknown kind is no reason to throw the description away.
  reasonKind: z.enum(SIGNALS).nullish().catch(null),
});

export const words = (s: string) => ` ${s.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/(\d)[,\s](?=\d)/g, "$1").replace(/[^a-z0-9.]+/g, " ")} `;
export const figures = (s: string) => words(s).match(/\d+(?:\.\d+)?/g) ?? [];
/** "It sells ..." needs its subject back when the sentence before it was dropped. */
const named = (s: string, company: string) => s.replace(/^It(?= )/, company).replace(/^Its(?= )/, `${company}'s`);
export const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s*[\u2013\u2014]\s*/g, ", ").replace(/\s+/g, " ").trim();
const cut = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max).replace(/\s+\S*$/, "")}...`);

/** Keeps what the source supports: every figure must be printed there, and so must the place. */
export function checkCompany(raw: z.infer<typeof Reply>, sources: { url: string; text: string }[], company: string): CompanyProfile | null {
  const text = words(sources.map((s) => s.text).join(" "));
  const printed = new Set(figures(text));
  const backed = (s: string) => figures(s).every((n) => printed.has(n));
  const summary = tidy(raw.summary)
    // Not at "!", which stands inside some company names.
    .split(/(?<=[.?])\s+(?=[A-Z0-9])/)
    .filter(backed)
    .slice(0, 2)
    .join(" ");
  if (!summary || !sources.length) return null;
  const short = tidy(raw.short).replace(/\.$/, "");
  const industry = tidy(raw.industry);
  const size = tidy(raw.size);
  const place = tidy(raw.place);
  const city = words(place.split(",")[0]!).trim();
  const cited = raw.url ? sources.find((s) => normalizeUrl(s.url) === normalizeUrl(raw.url!)) : undefined;
  return {
    short: cut(short && backed(short) ? short : industry || summary, 80),
    summary: cut(named(summary, company), 400),
    industry: industry && industry.length <= 40 ? industry : null,
    size: size && size.length <= 60 && figures(size).length > 0 && backed(size) ? size : null,
    place: city && place.length <= 60 && text.includes(` ${city} `) ? place : null,
    url: (cited ?? sources[0]!).url,
  };
}

/** The home page, and the site's own about page when it links to one. */
async function readSite(website: string, read: PageReader): Promise<{ url: string; text: string }[]> {
  const home = await read(website);
  const about = home?.aboutUrl && normalizeUrl(home.aboutUrl) !== normalizeUrl(home.url) ? await read(home.aboutUrl) : null;
  const pages = [home, about].filter((p): p is PageText => !!p).map((p) => ({ url: p.url, text: p.text.slice(0, PAGE_CHARS) }));
  return pages.reduce((n, p) => n + p.text.length, 0) >= ENOUGH_TEXT ? pages : [];
}

type Lead = Pick<typeof leads.$inferSelect, "id" | "company" | "domain" | "website" | "reason">;
type Found = { profile: CompanyProfile | null; kind: Signal | null };

async function lookUp(db: Db, userId: string, lead: Lead, read: PageReader): Promise<Found> {
  const domain = lead.domain ?? (lead.website ? normalizeDomain(lead.website) : null);
  if (!domain) return { profile: null, kind: null };
  const website = lead.website && /^https?:\/\//.test(lead.website) ? lead.website : `https://${domain}`;
  const pages = await readSite(website, read);
  const ask = async (from: typeof pages) => {
    const search = from.length === 0;
    const res = await runStep(db, {
      userId,
      prompt: companyProfilePrompt,
      vars: { company: lead.company, domain, pages: from, reason: lead.reason, searchBudget: search ? SEARCHES : 0 },
      schema: Reply,
      tier: "haiku",
      maxTokens: 2000,
      ...(search ? { webSearch: { maxUses: SEARCHES } } : {}),
      budgetUsd: LOOKUP_CAP_USD,
    });
    const sources = search
      ? res.response.searchResults.filter((r) => !isLinkedIn(r.url)).map((r) => ({ url: r.url, text: `${r.title ?? ""} ${r.excerpt ?? ""}` }))
      : from;
    return { profile: checkCompany(res.data, sources, lead.company), kind: res.data.reasonKind ?? null };
  };
  const first = pages.length ? await ask(pages) : null;
  if (first?.profile) return first;
  // A site that says nothing useful (a login page, a parked name) gets the search too.
  try {
    const second = await ask([]);
    return { profile: second.profile, kind: first?.kind ?? second.kind };
  } catch (e) {
    if (!first || !(e instanceof LlmStepError)) throw e;
    return first;
  }
}

/** Describes one lead's company. A failure is recorded as "looked, found nothing", and tried again after a week. */
export async function describeCompany(db: Db, userId: string, leadId: string, deps: { readPage: PageReader; now?: Date }) {
  const mine = and(eq(leads.userId, userId), eq(leads.id, leadId));
  const lead = await db.query.leads.findFirst({ where: mine, columns: { id: true, company: true, domain: true, website: true, reason: true, companyProfile: true } });
  if (!lead || lead.companyProfile) return null;
  let found: Found = { profile: null, kind: null };
  try {
    found = await lookUp(db, userId, lead, deps.readPage);
  } catch (e) {
    if (!(e instanceof LlmStepError)) throw e;
    console.error("Company lookup failed", e.message);
  }
  await db
    .update(leads)
    .set({
      companyProfile: found.profile,
      companyRequestedAt: null,
      companyCheckedAt: deps.now ?? new Date(),
      ...(found.kind ? { reasonKind: found.kind } : {}),
      // Compared before anything was known about the company: compare it again.
      ...(found.profile ? { clientMatch: null } : {}),
    })
    .where(mine);
  return found.profile;
}

/** Whether the user's company lookups and comparisons have used up the day's money. */
export async function companyMoneySpent(db: Db, userId: string, now = new Date()): Promise<boolean> {
  const [used] = await db
    .select({ usd: sql<number>`coalesce(sum(${llmCalls.costUsd}), 0)::float8` })
    .from(llmCalls)
    .where(and(eq(llmCalls.userId, userId), inArray(llmCalls.step, [companyProfilePrompt.id, clientMatchPrompt.id]), gte(llmCalls.createdAt, new Date(now.getTime() - 86_400_000))));
  return (used?.usd ?? 0) >= COMPANY_USD_PER_DAY;
}

/** Leads that still need their company described, or are due another try, and that no other job is on. */
const undescribed = (userId: string, now: Date) =>
  and(
    eq(leads.userId, userId),
    isNull(leads.companyProfile),
    ne(leads.outreachStatus, "rejected"),
    or(isNull(leads.companyRequestedAt), lt(leads.companyRequestedAt, new Date(now.getTime() - CLAIM_MINUTES * 60_000))),
    or(isNull(leads.companyCheckedAt), lt(leads.companyCheckedAt, new Date(now.getTime() - RETRY_DAYS * 86_400_000))),
  );

/** Newest leads without a description, or only the given ones, marked as being looked up so two jobs never pay for the same one. */
export async function claimCompanies(db: Db, userId: string, now = new Date(), only?: string[]): Promise<string[]> {
  if (only?.length === 0 || (await companyMoneySpent(db, userId, now))) return [];
  const open = and(undescribed(userId, now), only ? inArray(leads.id, only) : undefined);
  const next = await db.select({ id: leads.id }).from(leads).where(open).orderBy(desc(leads.createdAt), desc(leads.id)).limit(COMPANIES_AT_ONCE);
  if (!next.length) return [];
  const rows = await db
    .update(leads)
    .set({ companyRequestedAt: now })
    .where(and(open, inArray(leads.id, next.map((l) => l.id))))
    .returning({ id: leads.id });
  return rows.map((r) => r.id);
}

/** Looks up the claimed leads, a few at a time. */
export async function describeCompanies(db: Db, userId: string, leadIds: string[], deps: { readPage: PageReader; now?: Date }) {
  const left = [...leadIds];
  const worker = async () => {
    for (let id = left.shift(); id; id = left.shift()) {
      try {
        await describeCompany(db, userId, id, deps);
      } catch (e) {
        console.error(`Company lookup for lead ${id} failed`, reasonForLog(e));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(TOGETHER, leadIds.length) }, worker));
}

/** Whether any lead still needs its company described, or is due another try. Asks the same question as a claim, without claiming. */
export async function companiesWaiting(db: Db, userId: string, now = new Date()): Promise<boolean> {
  return !!(await db.query.leads.findFirst({ where: undescribed(userId, now), columns: { id: true } }));
}

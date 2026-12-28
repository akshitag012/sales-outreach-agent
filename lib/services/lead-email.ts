/**
 * Email for a lead that was stored without one (R4). Two ways, both started by the user for one lead at a time:
 * look for a published address, or type one in. An address found here is only shown; the user decides to use it.
 */
import { and, eq, gt, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { evidence, leads, llmCalls, messages, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { normalizeDomain } from "@/lib/domains";
import { providerFor, splitName } from "@/lib/enrichment";
import { LOOKUPS_PER_DAY, LOOKUPS_USED } from "@/lib/limits";
import { isLinkedIn, normalizeUrl, printsEmail, type EmailOnPage } from "@/lib/links";
import { LlmStepError, runStep } from "@/lib/llm";
import type { SearchResult } from "@/lib/llm/types";
import { fold } from "@/lib/services/person-profile";
import { atFirstMessage, requestDrafts, restoreSkipped } from "@/lib/services/drafts";
import { localParts } from "@/lib/today";
import { emailLookupPrompt } from "@/prompts/email-lookup";

const EMAIL_RE = /^[^\s@<>"',;:()]+@[^\s@<>"',;:()]+\.[^\s@<>"',;:()]+$/;
const SEARCHES = 3;
/** The most one lookup may cost. With open models it costs about a tenth of this. */
const LOOKUP_CAP_USD = 0.3;

/** They sell or trade contact details, often guessed from a pattern, so their word is not a source. */
const BROKERS = ["rocketreach", "contactout", "zoominfo", "apollo", "lusha", "signalhire", "hunter", "aeroleads", "leadiq", "adapt", "easyleadz", "snov", "seamless", "datanyze", "theorg", "clearbit", "kaspr", "getprospect", "skrapp", "email-format"];

const LookupSchema = z.object({
  email: z.string().nullable(),
  kind: z.enum(["person", "shared"]).nullable().optional(),
  sourceUrl: z.string().nullable().optional(),
});

/** source: the public page's URL, or "apollo" or "hunter". shared: it may be a team or company address, not the person's own. */
export type FoundEmail = { email: string; source: string; shared: boolean };

/** The same organisation: one domain is the other, sits under it, or differs only in the ending (x.in and x.com). */
function sameOrg(a: string, b: string) {
  if (a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`)) return true;
  const stem = (d: string) => d.split(".")[0]!;
  return stem(a) === stem(b) && stem(a).length > 3;
}

/** Whether the part before the @ holds the person's first or last name. "ceo@" and "hr@" are shared, whoever reads them. */
function namesOwner(email: string, name: string) {
  const local = fold(email.split("@")[0]!).replace(/ /g, "");
  return fold(name).split(" ").some((p) => p.length > 2 && local.includes(p));
}

/** The model's word is not enough: the address must be printed on a page the search returned, and tie to the company. */
export async function checkFound(
  raw: z.infer<typeof LookupSchema>,
  results: SearchResult[],
  lead: { name: string; domain: string },
  emailOnPage: EmailOnPage,
): Promise<FoundEmail | null> {
  const email = raw.email?.trim().toLowerCase();
  if (!email || !EMAIL_RE.test(email) || !raw.sourceUrl) return null;
  const want = normalizeUrl(raw.sourceUrl);
  const page = results.find((r) => normalizeUrl(r.url) === want);
  if (!page || isLinkedIn(page.url)) return null;
  const host = normalizeDomain(page.url)!;
  if (host.split(".").some((part) => BROKERS.includes(part))) return null;
  if (!sameOrg(email.split("@")[1]!, lead.domain) && !sameOrg(host, lead.domain)) return null;
  // Some sites refuse the app but let the search engine read them. Its extract of the page then shows the address.
  if (!printsEmail(page.excerpt ?? "", email) && !(await emailOnPage(page.url, email))) return null;
  return { email, source: page.url, shared: raw.kind !== "person" || !namesOwner(email, lead.name) };
}

async function own(db: Db, userId: string, leadId: string) {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new Error("Lead not found");
  return lead;
}

/** Looks for a published address: the user's Apollo or Hunter key first, when there is one, then a web search. */
export async function findLeadEmail(db: Db, userId: string, leadId: string, deps: { emailOnPage: EmailOnPage; now?: () => Date }): Promise<FoundEmail | null> {
  const lead = await own(db, userId, leadId);
  const domain = lead.domain ?? normalizeDomain(lead.website);
  if (!lead.stakeholderName || !domain) throw new Error("This lead has no person or website to search with");
  const user = (await db.query.users.findFirst({ where: eq(users.id, userId) }))!;
  const now = deps.now?.() ?? new Date();

  const provider = await providerFor(user);
  const name = splitName(lead.stakeholderName);
  if (provider && name) {
    try {
      const hit = await provider.findEmail({ ...name, domain, company: lead.company });
      if (hit?.email && EMAIL_RE.test(hit.email)) {
        await track(db, userId, "email_lookup", { leadId, found: true, by: hit.source });
        return { email: hit.email.toLowerCase(), source: hit.source, shared: false };
      }
    } catch (e) {
      console.error("Email lookup failed", (e as Error).message);
    }
  }

  // Only searches that cost something count, so an outage at the model provider does not use up the day.
  const used = await db.$count(
    llmCalls,
    and(
      eq(llmCalls.userId, userId),
      eq(llmCalls.step, emailLookupPrompt.id),
      gt(llmCalls.costUsd, 0),
      gte(llmCalls.createdAt, new Date(now.getTime() - 86_400_000)),
    ),
  );
  if (used >= LOOKUPS_PER_DAY) throw new Error(LOOKUPS_USED);
  let found: FoundEmail | null;
  try {
    const res = await runStep(db, {
      userId,
      prompt: emailLookupPrompt,
      vars: { today: localParts(now, user.timeZone).date, name: lead.stakeholderName, title: lead.title, company: lead.company, domain, searchBudget: SEARCHES },
      schema: LookupSchema,
      tier: "sonnet",
      // 2,000 ran out once in 8 live lookups, spent on thinking.
      maxTokens: 4000,
      webSearch: { maxUses: SEARCHES },
      budgetUsd: LOOKUP_CAP_USD,
    });
    found = await checkFound(res.data, res.response.searchResults, { name: lead.stakeholderName, domain }, deps.emailOnPage);
  } catch (e) {
    if (!(e instanceof LlmStepError)) throw e;
    console.error("Email lookup failed", e.message);
    throw new Error("The search did not finish. Try again in a minute.");
  }
  await track(db, userId, "email_lookup", { leadId, found: !!found, by: "search" });
  return found;
}

const DRAFT_ON_NEW_EMAIL = ["not_contacted", "drafted", "approved", "sent"];

/**
 * Saves the address the user chose and asks for an email draft when the lead has none. `source` is where it is from:
 * a page's URL, "apollo", "hunter", or nothing when the user typed the address in. Returns the leads to draft. `ask` asks
 * for the drafts, once the address is saved.
 */
export async function setLeadEmail(db: Db, userId: string, leadId: string, input: { email: string; source?: string | null }, now = new Date(), ask = requestDrafts) {
  const lead = await own(db, userId, leadId);
  const email = input.email.trim().toLowerCase();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new Error("That does not look like an email address");
  const given = input.source?.trim() ?? "";
  const fromPage = /^https?:\/\/[^\s]+$/i.test(given);
  const source = fromPage ? given.slice(0, 2000) : given === "apollo" || given === "hunter" ? given : "user";
  await db.transaction(async (tx) => {
    await tx.update(leads).set({ email, emailSource: source }).where(and(eq(leads.userId, userId), eq(leads.id, leadId)));
    // Emails still waiting for approval go to the new address.
    await tx
      .update(messages)
      .set({ toEmail: email })
      .where(and(eq(messages.userId, userId), eq(messages.leadId, leadId), eq(messages.channel, "email"), inArray(messages.status, ["drafted", "flagged"])));
    if (fromPage) await tx.insert(evidence).values({ userId, leadId, url: source, quote: email, kind: "email" });
  });
  await track(db, userId, "lead_email_added", { leadId, source: fromPage ? "page" : source });
  if (!DRAFT_ON_NEW_EMAIL.includes(lead.outreachStatus)) return [];
  const msgs = await db.query.messages.findMany({ where: and(eq(messages.userId, userId), eq(messages.leadId, leadId)) });
  const has = msgs.some((m) => m.channel === "email" && ["drafted", "flagged", "approved", "sent"].includes(m.status));
  // Follow ups go out on the channels the first message used, so a lead past its first message gets no email.
  if (has || !atFirstMessage(lead, msgs)) return [];
  // An email skipped earlier, perhaps because the address was wrong, comes back for the new one.
  if (await restoreSkipped(db, userId, leadId, "email")) return [];
  return ask(db, userId, [leadId], now);
}

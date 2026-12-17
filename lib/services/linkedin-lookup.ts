import { z } from "zod";
import type { Db } from "@/db";
import { LlmStepError, modelFor, runStep } from "@/lib/llm";
import type { SearchResult } from "@/lib/llm/types";
import { isLinkedIn, normalizeUrl } from "@/lib/links";
import { companyKeys, fold, linkedinMatches } from "@/lib/services/person-profile";
import { linkedinLookupPrompt } from "@/prompts/linkedin-lookup";

const SEARCHES = 2;

const LookupSchema = z.object({
  match: z.enum(["same", "replacement", "none"]),
  linkedinUrl: z.string().nullable().optional(),
  name: z.string().nullable().optional(),
  title: z.string().nullable().optional(),
  why: z.string().nullable().optional(),
});
export type LookupReply = z.infer<typeof LookupSchema>;

export type Person = { name: string; title: string; company: string; domain: string };
export type LinkedInHit = {
  linkedinUrl: string;
  linkedinSource: string;
  name: string;
  title: string;
  /** True when the profile belongs to someone else than research named: the current holder of the role. */
  replaced: boolean;
};

const slugOf = (url: string) => url.match(/linkedin\.com\/in\/([^/?#]+)/i)?.[1]?.toLowerCase() ?? null;

/** First name or its initial, plus the last name. "S Dutta" passes for Shaoli Dutta only if the URL spells it out. */
export function namesPerson(r: SearchResult, name: string): boolean {
  const parts = fold(name).replace(/^(dr|mr|ms|mrs|prof)\s+/, "").split(" ").filter(Boolean);
  if (parts.length < 2) return false;
  const first = parts[0]!;
  const last = parts[parts.length - 1]!;
  const title = ` ${fold(r.title ?? "")} `;
  if (title.includes(` ${first} `) && title.includes(` ${last} `)) return true;
  // "G. Sukesh Reddy" is written out as "Garlapati Sukesh Reddy".
  const full = parts.filter((p) => p.length > 1);
  if (first.length === 1 && full.length >= 2 && full.every((p) => title.includes(` ${p} `))) return true;
  const slug = (slugOf(r.url) ?? "").replace(/[^a-z0-9]/g, "");
  return first.length > 1 && slug.startsWith(first + last) && title.includes(` ${last} `);
}

/** The company shows in the result itself, or in a post by the same profile that the search also returned. */
export function showsCompany(r: SearchResult, results: SearchResult[], company: string, domain: string): boolean {
  const { words, stem } = companyKeys(company, domain);
  const has = (x: SearchResult) => {
    const text = fold(`${x.title ?? ""} ${x.excerpt ?? ""}`);
    return words.some((w) => ` ${text} `.includes(` ${w} `)) || (stem.length > 3 && text.replace(/ /g, "").includes(stem));
  };
  if (has(r)) return true;
  const slug = slugOf(r.url);
  return !!slug && results.some((x) => x.url.toLowerCase().includes(`linkedin.com/posts/${slug}_`) && has(x));
}

/** R5: the URL must be a /in/ search result that names the person and shows the company. The model's word is not enough. */
export function checkLookup(raw: LookupReply, results: SearchResult[], person: Person): LinkedInHit | null {
  if (raw.match === "none" || !raw.linkedinUrl) return null;
  const want = normalizeUrl(raw.linkedinUrl);
  const hit = results.find((r) => normalizeUrl(r.url) === want && isLinkedIn(r.url) && !!slugOf(r.url));
  if (!hit) return null;
  const name = raw.name?.trim() || person.name;
  if (!namesPerson(hit, name) || !showsCompany(hit, results, person.company, person.domain)) return null;
  // Trust the result over the label: a different name is a different person.
  const replaced = raw.match === "replacement" || !namesPerson(hit, person.name);
  if (replaced && !raw.title?.trim()) return null;
  return {
    linkedinUrl: hit.url,
    linkedinSource: `Search result: ${hit.title}`,
    name: replaced ? name : person.name,
    title: replaced ? raw.title!.trim() : person.title,
    replaced,
  };
}

/** Looks for the person's profile, then for whoever holds the role now. Null means no checked profile was found. */
export async function findLinkedIn(
  db: Db,
  ctx: { userId: string; runId: string | null; today: string },
  person: Person,
  earlierResults: SearchResult[] = [],
  budgetUsd?: number,
): Promise<{ hit: LinkedInHit | null; costUsd: number }> {
  let costUsd = 0;
  try {
    const res = await runStep(db, {
      userId: ctx.userId,
      runId: ctx.runId,
      prompt: linkedinLookupPrompt,
      vars: { today: ctx.today, ...person, searchBudget: SEARCHES },
      schema: LookupSchema,
      // Haiku found the same profiles as Sonnet at a fifth of the cost. On OpenRouter only the strong model was tested.
      tier: modelFor("sonnet", linkedinLookupPrompt.id).provider === "anthropic" ? "haiku" : "sonnet",
      maxTokens: 2000,
      webSearch: { maxUses: SEARCHES, allowedDomains: ["linkedin.com"], maxResults: 10 },
      budgetUsd,
    });
    costUsd = res.costUsd;
    const hit = checkLookup(res.data, res.response.searchResults, person);
    if (hit) return { hit, costUsd };
  } catch (e) {
    if (!(e instanceof LlmStepError)) throw e;
    costUsd = e.costUsd;
    console.error("LinkedIn lookup failed", e.message);
  }
  // Research may already have seen the profile, with the person and company in the result title.
  const seen = earlierResults.find((r) => linkedinMatches(r, person.name, person.company, person.domain));
  return {
    hit: seen ? { linkedinUrl: seen.url, linkedinSource: `Search result: ${seen.title}`, name: person.name, title: person.title, replaced: false } : null,
    costUsd,
  };
}

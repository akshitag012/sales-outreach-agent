import { z } from "zod";
import type { Db } from "@/db";
import { LlmStepError, runStep } from "@/lib/llm";
import type { SearchResult } from "@/lib/llm/types";
import { isLinkedIn, normalizeUrl } from "@/lib/links";
import type { AboutLine } from "@/lib/types";
import { personProfilePrompt } from "@/prompts/person-profile";

const SEARCHES = 4;
const MAX_LINES = 4;

const ProfileSchema = z.object({
  linkedinUrl: z.string().nullable().optional(),
  about: z
    .array(
      z.object({
        text: z.string().min(1),
        url: z.string().nullable().optional(),
        date: z.string().nullable().optional(),
        guess: z.boolean().optional(),
      }),
    )
    .default([]),
});

export type PersonProfile = {
  linkedinUrl: string | null;
  /** The search result title that matched, kept as the URL's source. */
  linkedinSource: string | null;
  about: AboutLine[];
  costUsd: number;
};

export const fold = (s: string) =>
  s
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

const COMPANY_NOISE = new Set(["the", "and", "of", "pvt", "private", "ltd", "limited", "inc", "llc", "llp", "co", "company", "corp", "corporation", "group", "india", "technologies", "solutions", "services"]);

/** Words that identify the company: its name without legal suffixes, plus the domain's first label. */
export function companyKeys(company: string, domain: string) {
  const words = fold(company).split(" ").filter((w) => w.length > 2 && !COMPANY_NOISE.has(w));
  const stem = fold(domain.split(".")[0] ?? "").replace(/ /g, "");
  return { words, stem };
}

/**
 * R5: a LinkedIn result matches when its title names the person (first and last name) and the company
 * (a distinctive company word, or the domain name written together).
 */
export function linkedinMatches(r: SearchResult, name: string, company: string, domain: string): boolean {
  if (!/linkedin\.com\/in\//i.test(r.url) || !r.title) return false;
  const title = fold(r.title);
  const parts = fold(name).split(" ").filter((p) => p.length > 1);
  if (parts.length < 2) return false;
  const hasName = [parts[0]!, parts[parts.length - 1]!].every((p) => new RegExp(`\\b${p}\\b`).test(title));
  if (!hasName) return false;
  const { words, stem } = companyKeys(company, domain);
  const joined = title.replace(/ /g, "");
  return words.some((w) => new RegExp(`\\b${w}\\b`).test(title)) || (stem.length > 3 && joined.includes(stem));
}

const validDate = (s: string | null | undefined) =>
  s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null;

/**
 * Pick the LinkedIn URL from search results (never from the model's word alone), and keep About lines
 * whose source is a non-LinkedIn search result. Anything else becomes a Guess without a URL.
 */
export function checkProfile(
  raw: z.infer<typeof ProfileSchema>,
  results: SearchResult[],
  person: { name: string; company: string; domain: string },
): Omit<PersonProfile, "costUsd"> {
  const byUrl = new Map(results.map((r) => [normalizeUrl(r.url), r]));
  const matching = results.filter((r) => linkedinMatches(r, person.name, person.company, person.domain));
  const proposed = raw.linkedinUrl ? byUrl.get(normalizeUrl(raw.linkedinUrl)) : undefined;
  const pick = proposed && matching.includes(proposed) ? proposed : matching[0];

  const about: AboutLine[] = raw.about.slice(0, MAX_LINES).map((l) => {
    const src = l.url ? byUrl.get(normalizeUrl(l.url)) : undefined;
    const sourced = !!src && !isLinkedIn(src.url) && !l.guess;
    return {
      text: l.text.trim(),
      url: sourced ? src!.url : null,
      date: sourced ? validDate(l.date) : null,
      guess: !sourced,
    };
  });

  return {
    linkedinUrl: pick ? pick.url : null,
    linkedinSource: pick ? `Search result: ${pick.title}` : null,
    about,
  };
}

/** Runs the profile step for one stakeholder. Failures leave the profile empty rather than dropping the lead. */
export async function profilePerson(
  db: Db,
  ctx: { userId: string; runId: string; today: string },
  person: { name: string; title: string; company: string; domain: string },
  earlierResults: SearchResult[] = [],
  knownPages: { url: string; quote: string | null }[] = [],
  budgetUsd?: number,
): Promise<PersonProfile> {
  try {
    const res = await runStep(db, {
      userId: ctx.userId,
      runId: ctx.runId,
      prompt: personProfilePrompt,
      vars: { today: ctx.today, ...person, knownPages: knownPages.slice(0, 6), searchBudget: SEARCHES },
      schema: ProfileSchema,
      tier: "sonnet",
      maxTokens: 2000,
      webSearch: { maxUses: SEARCHES },
      budgetUsd,
    });
    return { ...checkProfile(res.data, [...res.response.searchResults, ...earlierResults], person), costUsd: res.costUsd };
  } catch (e) {
    if (!(e instanceof LlmStepError)) throw e;
    const linked = checkProfile({ about: [] }, earlierResults, person);
    return { ...linked, about: [], costUsd: e.costUsd };
  }
}

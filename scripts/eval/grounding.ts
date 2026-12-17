/** Automatic source checks, shown next to the human scores. They test that a URL was found, not that it backs the claim. */
import { extractJson } from "@/lib/llm";
import type { SearchResult } from "@/lib/llm/types";
import { isLinkedIn, normalizeUrl } from "@/lib/links";
import { namesPerson, showsCompany } from "@/lib/services/linkedin-lookup";
import type { LeadAuto, LeadOutput, Trace } from "./store";

const urlsIn = (v: unknown): string[] => {
  if (!v || typeof v !== "object") return [];
  const o = v as Record<string, unknown>;
  const lists = [o.evidence, o.about].flatMap((l) => (Array.isArray(l) ? l.map((x) => (x as Record<string, unknown>)?.url) : []));
  return [o.reasonUrl, o.emailSourceUrl, o.linkedinUrl, ...lists].filter((u): u is string => typeof u === "string" && /^https?:\/\//.test(u));
};

/** What the model itself cited in a unit, before the app dropped anything it could not match to a search result. */
export function citations(traces: Trace[]) {
  const results = traces.flatMap((t) => t.searchResults);
  const seen = new Set(results.map((r) => normalizeUrl(r.url)));
  const cited = new Set<string>();
  for (const t of traces) {
    if (t.step !== "lead_research" && t.step !== "linkedin_lookup" && t.step !== "person_profile") continue;
    try {
      for (const u of urlsIn(extractJson(t.text))) cited.add(normalizeUrl(u));
    } catch {
      // An unreadable reply is counted as a schema failure elsewhere.
    }
  }
  return { cited: cited.size, found: [...cited].filter((u) => seen.has(u)).length, seen, results: results as SearchResult[] };
}

export function checkLead(lead: LeadOutput["lead"], domain: string, traces: Trace[]): LeadAuto {
  const c = citations(traces);
  const found = (u: string | null) => !!u && c.seen.has(normalizeUrl(u));
  const li = lead.linkedinUrl;
  const matched =
    !!li &&
    isLinkedIn(li) &&
    c.results.some((r) => normalizeUrl(r.url) === normalizeUrl(li) && namesPerson(r, lead.stakeholderName ?? "") && showsCompany(r, c.results, lead.company, domain));
  return {
    citedUrls: c.cited,
    citedInSearch: c.found,
    reasonInSearch: found(lead.reasonUrl),
    linkedin: !li ? "none" : matched ? "match" : "mismatch",
    aboutSourced: lead.about.filter((a) => !a.guess && found(a.url)).length,
    aboutGuess: lead.about.filter((a) => a.guess).length,
    has: { name: !!lead.stakeholderName, title: !!lead.title, email: !!lead.email && !!lead.emailSource, linkedin: !!li },
  };
}

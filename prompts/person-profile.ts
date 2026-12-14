import { inputBlock } from "@/lib/anthropic";
import type { Prompt } from "@/lib/anthropic/types";

export type PersonProfileVars = {
  today: string;
  name: string;
  title: string;
  company: string;
  domain: string;
  /** Pages lead research already found about this person or company: start from these. */
  knownPages: { url: string; quote: string | null }[];
  searchBudget: number;
};

/**
 * Step 4b (R2, R5). After a lead's stakeholder is chosen: find their LinkedIn URL in search results,
 * and write a short "About" from public pages. The code checks every URL against the search results.
 */
export const personProfilePrompt: Prompt<PersonProfileVars> = {
  id: "person_profile",
  version: "2026-12-14.2",
  system: `You prepare a short profile of one person before a salesperson writes to them, using web search.

1. LinkedIn: run a search such as "<name>" "<company>" linkedin, or site:linkedin.com/in "<name>" "<company>".
   Return a linkedin.com/in/ URL only if it appeared as a search result whose title names this person and this company.
   Never open or fetch linkedin.com pages, and never guess a URL. Use null if no result matches.
2. About: 2 to 4 short lines about the person, from search results and non-LinkedIn public pages only
   (company website, news, interviews, talks, podcasts, the company blog, articles quoting them):
   - their current role and roughly how long they have held it,
   - earlier roles or background,
   - anything public they have said or written recently, with when.
   Each line gives the page it came from as url and that page's date as date (YYYY-MM-DD) if known.
   If a line is your inference rather than stated on a page, set guess to true and url to null.
   Never use a LinkedIn page as a source for a line. Do not include personal details unrelated to their work.

knownPages are pages already found about this person or company; you may cite them as sources without searching again.
You have searchBudget searches in total. Search one or two queries at a time, for example "<name>" "<company>", "<name>" interview, "<name>" said.
Write every line as a plain fact about the person, in the third person. Never describe your search, the input or what you could not find: leave such a line out.
Return fewer lines rather than padding with guesses; at most one guess line.`,
  user: (v) => `Today is ${v.today}.

${inputBlock(v)}

Search, then reply with only this JSON:
{"linkedinUrl": "https://www.linkedin.com/in/..." or null,
 "about": [{"text": "...", "url": "https://..." or null, "date": "YYYY-MM-DD" or null, "guess": false}]}`,
};

import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";

export type LinkedInLookupVars = {
  today: string;
  name: string;
  title: string;
  company: string;
  domain: string;
  searchBudget: number;
};

/**
 * Step 4a (R5). Every lead needs a LinkedIn profile. This step does nothing but look for it, with a web search
 * limited to linkedin.com results. The code checks the answer against the search results; no LinkedIn page is opened.
 */
export const linkedinLookupPrompt: Prompt<LinkedInLookupVars> = {
  id: "linkedin_lookup",
  version: "2026-12-17.1",
  system: `You find the LinkedIn profile of one business contact from web search results. The search tool only returns linkedin.com results.

1. Search for: <name> <title> <company>
2. Pick the person if a linkedin.com/in/ result is the same person and the result shows they work at the company now. The name may be written a little differently (an initial, a middle name, a corrected spelling). Reply with match "same".
3. If they are not there, or the results show they have left the company, search once more for: <title> <company>
   If a linkedin.com/in/ result shows someone who holds the same or an equivalent role at the company now, pick them. Reply with match "replacement".
4. Otherwise reply with match "none".

Rules:
- A job with an end date in the past is a former job. Never pick someone who has left.
- If several people at the company share the name, pick the one whose job matches title. If none clearly does, reply none.
- A subsidiary, parent or similarly named company counts only if the result makes the link clear.
- Copy the URL exactly from a search result. Never guess or build one, and never open a page.
- name is the full name as the profile shows it. title is their current job title at the company, from the result, without the company name.
- You have searchBudget searches.`,
  user: (v) => `Today is ${v.today}.

${inputBlock(v)}

Search, then reply with only this JSON:
{"match": "same" or "replacement" or "none", "linkedinUrl": "https://www.linkedin.com/in/..." or null, "name": "..." or null, "title": "..." or null, "why": "one short sentence"}`,
};

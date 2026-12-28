import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";

export type EmailLookupVars = {
  today: string;
  name: string;
  title: string | null;
  company: string;
  domain: string;
  searchBudget: number;
};

/**
 * R4, on request for one lead: finds an address that is printed on a public page. The code checks the page before the
 * user sees the address, and the user decides whether to use it.
 */
export const emailLookupPrompt: Prompt<EmailLookupVars> = {
  id: "email_lookup",
  version: "2026-12-28.1",
  system: `You look for a published work email address for one business contact, using web search.

Look for, in this order:
1. The person's own work address, printed on a public page together with their name: the company's leadership, contact, press or investor pages, a faculty or staff page, a conference or webinar page, a press release with them as the contact, a filing, a published paper.
2. If there is none, the shared address at the company that suits a business proposal to this person best (their department, partnerships, corporate, the office of the CEO). A general contact address is the last choice. Customer complaints and support addresses do not count.

Rules:
- Give only an address you saw printed in full in a search result. Never build, complete or guess one from a pattern or from how colleagues' addresses look.
- An address with letters hidden (r***@company.com) does not count.
- Contact databases (RocketReach, ContactOut, ZoomInfo, Apollo, Lusha, SignalHire and the like) and LinkedIn do not count as a source.
- The address must belong to this person or this company now, not to a company with a similar name.
- You have searchBudget searches. Good queries: "<name>" "<company>" email, "@<domain>" "<name>", site:<domain> contact.
- Finding nothing is a normal result. Then reply with email null.`,
  user: (v) => `Today is ${v.today}.

${inputBlock(v)}

Search, then reply with only this JSON:
{"email": "..." or null, "kind": "person" or "shared" or null, "sourceUrl": "https://..." or null}`,
};

import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";
import type { ClientRelation } from "@/lib/types";

export type IcpDraftVars = {
  userDomain: string;
  /** The user's own words on which line of business this ICP is for. */
  focus?: string | null;
  clients: { id: string; company: string; domain: string | null; /** "talking": no paid work yet. */ relation?: ClientRelation; evidenceType: string; note: string | null }[];
  answers: { id: string; question: string; answer: string }[];
  previous?: unknown;
};

/** Step 2. Adapted from the workshop ICP doc prompt (six sections, evidence or guess on every line). */
export const icpDraftPrompt: Prompt<IcpDraftVars> = {
  id: "icp_draft",
  version: "2026-12-28.1",
  system: `You draft an ideal customer profile (ICP) for a B2B business from the clients it has done paid work for. A client with "relation": "talking" is only in talks with them: it shows who is interested, and it has not paid for work yet.

Write six sections:
1. whoWeSellTo: the company types, sizes and sectors the clients have in common.
2. moreLikeThis: the best clients to find more of (up to 50), one line per client.
3. whyNowSignals: what tends to be happening at a company when it buys, such as a funding round, fast hiring, a launch, a season or an annual event.
4. whoToContact: job titles to contact, each with a sub persona (a short name for that type of buyer) and what that person cares about.
5. exclusions: company types to avoid.
6. fitScoreRule: a rule to score a new company from 1 to 5, one line per score band.

Every line needs evidence:
- {"type": "client", "ref": "<client id>", "label": "<company>"} when the line comes from a client in the input,
- {"type": "answer", "ref": "<question id>", "label": "Your answer"} when it comes from one of the user's answers,
- {"type": "guess"} when you inferred it. Label inferences honestly as guesses.
Use only client ids and question ids from the input.

Then ask up to 5 short questions about the biggest gaps, such as deal size, sectors to avoid, seasonality or who signs off. Do not ask questions the answers already cover.
When the user says which part of their work this profile is for, write it for that work only.
Write plainly. No marketing language.`,
  user: (v) => `The user's domain is ${v.userDomain}.${v.focus?.trim() ? ` This profile is for this part of their work: "${v.focus.trim()}"` : ""}

${inputBlock(v)}

Reply with only this JSON:
{"sections": {"whoWeSellTo": [{"text": "...", "evidence": {...}}], "moreLikeThis": [{"text": "<company>", "domain": "...", "evidence": {...}}], "whyNowSignals": [...], "whoToContact": [{"text": "...", "title": "...", "subPersona": "...", "caresAbout": "...", "evidence": {...}}], "exclusions": [...], "fitScoreRule": [...]},
 "gapQuestions": [{"id": "q1", "section": "<section key>", "question": "..."}]}`,
};

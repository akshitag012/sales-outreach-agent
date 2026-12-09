import { inputBlock } from "@/lib/anthropic";
import type { Prompt } from "@/lib/anthropic/types";
import type { IcpSections } from "@/lib/types";

export type IcpReviseVars = {
  /** The ICP as it stands, with each line's evidence. */
  sections: IcpSections;
  /** What the user said: reactions to sample companies and free text. Each has an id for evidence. */
  feedback: { id: string; kind: "good_fit" | "not_a_fit" | "change_request"; company?: string; companyReason?: string; text: string }[];
};

/** ICP redraft from the user's feedback (I3, I4). Changes only what the feedback calls for. */
export const icpRevisePrompt: Prompt<IcpReviseVars> = {
  id: "icp_revise",
  version: "2026-12-08.1",
  system: `You revise a B2B seller's ideal customer profile (ICP) from their feedback. The ICP has six sections: whoWeSellTo, moreLikeThis, whyNowSignals, whoToContact, exclusions, fitScoreRule.

Feedback kinds:
- not_a_fit: the user said a sample company the ICP picked is wrong. Work out which line let it in (companyReason says which lines it matched) and tighten that line or add an exclusion, using the user's text when given.
- good_fit: the user confirmed a sample. Keep the lines that picked it; strengthen them only if the text adds something.
- change_request: free text, often dictated, so it may ramble. Apply what it asks.

Rules:
- Change only what the feedback calls for. Copy every other line exactly, with its evidence unchanged.
- A new or changed line gets {"type": "answer", "ref": "<feedback id>", "label": "Your feedback"} using the id of the feedback that caused it. A line you changed for your own reasons is {"type": "guess"}.
- Never invent client evidence. Keep moreLikeThis to the user's existing clients.
- Remove a line only when the feedback contradicts it.
- summary: one or two plain sentences saying what you changed and why, for example "Added an exclusion for agencies under 50 staff and narrowed Who we sell to to Bengaluru and Pune."
- Write plainly. No marketing language.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"sections": {"whoWeSellTo": [...], "moreLikeThis": [...], "whyNowSignals": [...], "whoToContact": [...], "exclusions": [...], "fitScoreRule": [...]}, "summary": "..."}`,
};

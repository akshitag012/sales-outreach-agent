import { inputBlock } from "@/lib/anthropic";
import type { Prompt } from "@/lib/anthropic/types";

export type QualityCheckVars = {
  channel: "email" | "linkedin";
  subject: string | null;
  body: string;
  lead: { company: string; stakeholderName: string | null; reason: string | null };
  evidence: { url: string; quote: string | null }[];
  priorContact: { kind: "email" | "meeting"; date: string; subject: string }[];
};

/** Step 6 (D3). Haiku checks personalisation, a single ask and unsupported claims. */
export const qualityCheckPrompt: Prompt<QualityCheckVars> = {
  id: "quality_check",
  version: "2026-12-07.1",
  system: `You check an outreach draft before a person reviews it. Fail the draft if any of these is true:
1. It is not personalised: it does not refer to the lead's specific reason or company.
2. It makes more than one ask, or no ask.
3. It states a fact about the lead, their company or past contact that is not supported by the lead's reason, the evidence quotes or priorContact. General statements about the sender's own offer are fine.
Give one short reason per problem. Pass the draft if none of these is true.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"pass": true or false, "reasons": ["..."]}`,
};

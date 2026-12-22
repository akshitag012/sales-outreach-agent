import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";

export type QualityCheckVars = {
  /** YYYY-MM-DD. */
  today: string;
  channel: "email" | "linkedin";
  subject: string | null;
  body: string;
  lead: { company: string; stakeholderName: string | null; reason: string | null };
  /** Inferences about the lead, which a draft may only word as a guess. */
  guesses: string[];
  evidence: { url: string; quote: string | null }[];
  priorContact: { kind: "email" | "meeting"; date: string; subject: string }[];
};

/** Step 6 (D3). Haiku checks personalisation, a single ask and unsupported claims. */
export const qualityCheckPrompt: Prompt<QualityCheckVars> = {
  id: "quality_check",
  version: "2026-12-21.1",
  system: `You check an outreach draft before a person reviews it. Fail the draft if any of these is true:
1. It is not personalised: it does not refer to the lead's specific reason or company.
2. It makes more than one ask, or no ask.
3. It states a fact about the lead, their company or past contact that is not supported by the lead's reason, the evidence quotes or priorContact. General statements about the sender's own offer are fine. Entries in guesses are inferences, not support: a draft that states one as fact fails, while one worded as the sender's guess ("I'd guess", "maybe") is fine.
4. It describes an event dated before today as upcoming or starting now.
Give one short reason per problem. Pass the draft if none of these is true.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"pass": true or false, "reasons": ["..."]}`,
};

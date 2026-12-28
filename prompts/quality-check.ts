import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";
import type { DraftWriterVars } from "./draft-writer";
import { DISCOVERY_ASK } from "./baseline-voice";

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
  /** The client the writer was allowed to mention, exactly as it got it. Null: none. Left out: not checked. */
  similarWork?: DraftWriterVars["similarWork"];
  /** voice.notes.proof: clients and results the user allows in every draft. */
  senderProof?: string | null;
};

/** Step 6 (D3). Haiku checks personalisation, a single ask and unsupported claims. */
export const qualityCheckPrompt: Prompt<QualityCheckVars> = {
  id: "quality_check",
  version: "2026-12-28.2",
  system: `You check an outreach draft before a person reviews it. Fail the draft if any of these is true:
1. It is not personalised: it does not refer to the lead's specific reason or company.
2. It makes more than one ask, or no ask. An invitation to a call is an ask, as a statement or as a question.
3. It states a fact about the lead, their company or past contact that is not supported by the lead's reason, the evidence quotes or priorContact. A date, a season or a figure that differs from the one in the reason or the evidence is not supported ("spring 2027" when the reason says "by summer 2027"). Entries in guesses are inferences, not support: a draft that states one as fact fails, while one worded as the sender's guess ("I'd guess", "maybe") is fine.
4. It describes an event dated before today as upcoming or starting now.
5. Only when similarWork is in the input: it says something about the sender's own clients that similarWork and senderProof do not support. It names a client whose name is in neither similarWork.name nor senderProof, or it says the sender works with a client now when relation is "past", or similarWork is null and it claims a client that senderProof does not mention.

These are fine, so never fail a draft for them:
- "${DISCOVERY_ASK}" This is exactly one ask.
- A follow up that mentions the first message, or the 20 minute call it offered ("the call I mentioned"). priorContact shows only the subject of that message, and the call was in it.
- The sender describing their own offer: what a session covers, how long it is, who it is for, what people work on in it. That is about the sender's service, even when it says "your managers", and needs no evidence.
- What similarWork says the sender does or did, in other words too. With similarWork.name null, a description without a name ("a quick service restaurant chain") is right.
Give one short reason per problem. Pass the draft if none of the five is true.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"pass": true or false, "reasons": ["..."]}`,
};

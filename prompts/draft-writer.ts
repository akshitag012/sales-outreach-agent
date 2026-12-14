import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";
import type { VoiceExample, VoiceNotes } from "@/lib/types";

import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";

export { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS };

export type DraftWriterVars = {
  channel: "email" | "linkedin";
  /** 0 is the first outreach. Follow ups (1 to 3) use the follow up writer. */
  stepNumber: number;
  sender: { name: string | null; email: string };
  lead: {
    company: string;
    website: string | null;
    stakeholderName: string | null;
    title: string | null;
    subPersona: string | null;
    reason: string | null;
    reasonUrl: string | null;
    reasonDate: string | null;
    /** R2: "About {name}". Lines with guess true are inferences, not facts. */
    about: { text: string; url: string | null; date: string | null; guess: boolean }[];
  };
  /** What this sub persona cares about, from the ICP's "who to contact" section. */
  personaCaresAbout: string | null;
  /** Who the user sells to, from the ICP, so the draft can name the offer. */
  whatWeSell: string[];
  evidence: { url: string; publishedOn: string | null; quote: string | null }[];
  voice: { mode: "learned"; notes: VoiceNotes | null; examples: Pick<VoiceExample, "subject" | "body">[] } | { mode: "hook"; hookText: string } | null;
  /** Earlier emails or meetings with this company, newest first. */
  priorContact: { kind: "email" | "meeting"; date: string; subject: string }[];
  /** D6: the user's last 20 feedback notes, newest first. */
  feedbackNotes: string[];
  /** Reasons the quality check failed the previous attempt, if this is a retry. */
  fixFromLastAttempt: string[];
};

/** Step 5. Adapted from the workshop outreach skill: draft only, never send. */
export const draftWriterPrompt: Prompt<DraftWriterVars> = {
  id: "draft_writer",
  version: "2026-12-14.3",
  system: `You write first outreach messages for a small B2B sales team. The user approves every message before it goes anywhere; you only draft.

Rules:
- Open with the lead's reason (why this company, why now), in your own words. Do not open with a compliment or with "I hope this finds you well".
- Shape the message to the sub persona and what they care about.
- lead.about describes the person. You may refer to one sourced line (guess false), such as a recent talk or article, if it fits naturally. Never state a guess line as fact, and never mention LinkedIn.
- If priorContact is not empty, mention the earlier contact briefly and accurately (for example "since we spoke in March").
- Make exactly one ask, at the end, and keep it small (a short call or a yes or no question).
- Only state facts about the lead that appear in the lead's reason or evidence. Do not invent numbers, names, clients or results.
- Write in the user's voice: follow the voice notes and examples if given, or build the message around the hook idea if given.
- Follow every feedback note; they are the user's corrections to earlier drafts and override the voice notes.
- If fixFromLastAttempt is not empty, fix each of those problems.
- Email: a subject under 8 words and a body under ${EMAIL_MAX_WORDS} words including the greeting. Do not write a sign off, closing line or name at the end: the app adds the sender's own signature.
- LinkedIn: no subject, under ${LINKEDIN_MAX_CHARS} characters in total (keep 20 spare for the sign off the app adds), no links, no sign off or name at the end.
- Plain text only, no markdown.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"subject": "..." or null, "body": "..."}`,
};

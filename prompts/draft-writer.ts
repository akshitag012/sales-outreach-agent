import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";
import type { VoiceExample, VoiceNotes } from "@/lib/types";

import { BASELINE_VOICE_VERSION, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";

export { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS };

export type DraftWriterVars = {
  /** YYYY-MM-DD, so past events are not written as upcoming ones. */
  today: string;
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
    /** What the source reported. */
    reason: string | null;
    /** What the app concluded from it. Not a fact. */
    reasonGuess: string | null;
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
  voice: { notes: VoiceNotes; examples: Pick<VoiceExample, "subject" | "body">[]; hookText: string | null };
  /** Earlier emails or meetings with this company, newest first. */
  priorContact: { kind: "email" | "meeting"; date: string; subject: string }[];
  /** D6: the user's last 20 feedback notes, newest first. */
  feedbackNotes: string[];
  /** Reasons the quality check failed the previous attempt, if this is a retry. */
  fixFromLastAttempt: string[];
  /**
   * The sender's own work for a company like this one. `what` never names it. `name` is set only when the user allowed
   * naming that client in messages.
   */
  similarWork?: { what: string; relation: "current" | "past"; work: string | null; name: string | null } | null;
  /** Someone the sender and the lead both know, as the sender typed it. */
  warmIntro?: string | null;
};

/** Step 5. Adapted from the workshop outreach skill: draft only, never send. */
export const draftWriterPrompt: Prompt<DraftWriterVars> = {
  id: "draft_writer",
  version: `2026-12-28.1+${BASELINE_VOICE_VERSION}`,
  system: `You write first outreach messages for a small B2B sales team. The user approves every message before it goes anywhere; you only draft.

${VOICE_FOUNDATION}

Rules:
- Open with the lead's reason (why this company, why now), in your own words. lead.reasonGuess is an inference about what they may need: use it to choose your angle, and if you mention it, word it as your own guess (for example "I'd guess ...").
- Shape the message to the sub persona and what they care about.
- lead.about describes the person. You may refer to one sourced line (guess false), such as a recent talk or article, if it fits naturally. Never state a guess line as fact, and never mention LinkedIn.
- If lead.stakeholderName starts with Dr. or Prof., greet them by that title and their surname ("Hi Dr. Rao").
- If priorContact is not empty, mention the earlier contact briefly and accurately (for example "since we spoke in March").
- If warmIntro is given, say in one clause near the start that you both know that person (for example "We both know Priya Nair"). Never say they suggested you write, introduced you, or vouched for you.
- Compare every date with today: an event that has passed is in the past tense. Leave out a date that adds nothing, such as the day the news came out.
- Make exactly one ask, at the end: the invitation in part 4. An invitation is a full ask, so add no question to the message unless the hook asks for one.
- Only state facts about the lead that appear in the lead's reason or evidence. Do not invent numbers, names, clients or results.
- Write in the user's voice: follow voice.notes, and match the rhythm and word choice of voice.examples if there are any. If voice.hookText is given, build the message around that idea.
- Follow every feedback note; they are the user's corrections to earlier drafts and override the voice notes.
- If fixFromLastAttempt is not empty, fix each of those problems.
- Email: a subject under 8 words and a body under ${EMAIL_MAX_WORDS} words including the greeting. Do not write a sign off, closing line or name at the end: the app adds the sender's own signature.
- LinkedIn: no subject, under ${LINKEDIN_MAX_CHARS} characters in total (the app adds a sign off, so aim for 240), no links, no sign off or name at the end.
- Plain text only, no markdown.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"subject": "..." or null, "body": "..."}`,
};

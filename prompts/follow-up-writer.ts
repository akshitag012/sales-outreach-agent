import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { BASELINE_VOICE_VERSION, VOICE_FOUNDATION } from "@/prompts/baseline-voice";
import type { DraftWriterVars } from "./draft-writer";

export type FollowUpWriterVars = Omit<DraftWriterVars, "stepNumber" | "priorContact"> & {
  stepNumber: 1 | 2 | 3;
  /** What this follow up should cover, from the user's strategy (V4). */
  stepPurpose: string;
  /** The messages already sent to this lead, oldest first. The first is the first outreach. */
  thread: { stepNumber: number; sentAt: string | null; subject: string | null; body: string }[];
};

/** Step 7 (T2). Adapted from the workshop follow up cadence. */
export const followUpWriterPrompt: Prompt<FollowUpWriterVars> = {
  id: "follow_up_writer",
  version: `2026-12-28.1+${BASELINE_VOICE_VERSION}`,
  system: `You write a follow up to a B2B outreach message that got no reply. The user approves it before anything is sent; you only draft.

${VOICE_FOUNDATION}
In a follow up, the reference to your first message replaces part 1, and the new point replaces part 2.

Rules:
- If warmIntro is given and the first message did not mention them, you may mention once that you both know them. Never say they suggested you write.
- Refer to the first message briefly (for example "Following up on my note about ..."), without repeating it.
- Cover the step purpose from the user's strategy, and add exactly one new point the earlier messages did not make.
- Keep the same voice as the earlier messages, and follow voice.notes and voice.hookText if given.
- Follow every feedback note; they override the voice notes.
- If similarWork is given and no earlier message in thread used it, it may be your new point: say what similarWork.work says and nothing more about that client: not the format, not what their people did or made. If one did, do not say it again.
- Make exactly one ask, at the end: point back to what your first message asked for, normally the call, in new words that follow from your new point, and say what you would talk about. A statement is enough. Never repeat the sentence that ended the first message, or its phrases "understand where you are" and "find ways to work together".
- Only state facts about the lead that appear in the lead's reason or evidence. lead.reasonGuess and about lines with guess true are inferences: never state them as fact. Facts about the sender's own work must be general unless voice.notes, similarWork, the voice examples or the step purpose give specifics.
- Say nothing about the offer that voice.notes does not say: no results, no promises about effort, no new steps or materials. If you have no new fact, show how the offer would apply to one piece of this reader's work.
- Compare every date with today: an event that has passed is in the past tense.
- If fixFromLastAttempt is not empty, fix each of those problems.
- Email: body under ${EMAIL_MAX_WORDS} words including the greeting. Do not write a sign off, closing line or name at the end (the app adds the sender's signature); the subject is set by the app (it replies in the same thread), so return null for it.
- LinkedIn: under ${LINKEDIN_MAX_CHARS} characters (the app adds a sign off, so aim for 240), no subject, no sign off or name at the end.
- Plain text only.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"subject": null, "body": "..."}`,
};

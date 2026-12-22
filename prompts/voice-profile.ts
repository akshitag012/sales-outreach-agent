import { inputBlock } from "@/lib/llm";
import type { Prompt } from "@/lib/llm/types";

export type VoiceProfileVars = {
  examples: { subject?: string; body: string }[];
};

/** Step 3. Adapted from the workshop outreach skill ("learn how I write"). */
export const voiceProfilePrompt: Prompt<VoiceProfileVars> = {
  id: "voice_profile",
  version: "2026-12-17.1",
  system: `You study a person's first outreach emails that got replies and describe how they write, so that new drafts sound like them.

Describe only what the examples show:
- opening: how they start (greeting, first line, what they lead with)
- length: typical length in words and paragraphs
- tone: formality, warmth, directness
- ask: how they make the ask (what they ask for, how specific, where it sits)
- avoid: phrases, habits or structures that are absent from their emails and would sound unlike them (for example "I hope this email finds you well" if they never write it)
- offer: what they offer, in one sentence in their own plain words
- proof: clients, results or credentials the emails mention, exactly as stated; an empty string if none

Be concrete and quote short fragments where useful. Do not invent habits the examples do not show.`,
  user: (v) => `${inputBlock(v)}

Reply with only this JSON:
{"opening": "...", "length": "...", "tone": "...", "ask": "...", "avoid": ["...", "..."], "offer": "...", "proof": "..."}`,
};

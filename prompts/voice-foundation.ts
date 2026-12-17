import type { VoiceNotes } from "@/lib/types";

/**
 * V5: the voice every account starts with, shown on the Voice page for the user to edit. It is replaced field by
 * field by what the user saves or what is learned from their own emails.
 */
export const STARTER_VOICE: VoiceNotes = {
  opening: "Hi and their first name, then straight to what happened at their company. No introduction and no compliment first.",
  length: "Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences.",
  tone: "Like a message to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words.",
  ask: "One easy question they can answer in a line, such as whether 20 minutes next week would be useful.",
  avoid: [
    "I hope this finds you well",
    "I came across your profile",
    "I wanted to reach out",
    "Congratulations on your impressive growth",
    "Leverage, unlock, streamline, seamless, transform, empower",
  ],
};

/** The writing rules under every voice, for first messages and follow ups. The user's own notes win on style. */
export const VOICE_FOUNDATION = `How a message is built, in this order:
1. What happened at their company, stated plainly as news you read.
2. Why that made you write: one thing that tends to be hard for someone in their job at that moment. This is your experience or a question, never a claim about their company. Write "that usually means..." or "I'd guess...", and only once.
3. What you do about it, in one concrete sentence: what happens, for whom, how long. Use voice.notes.offer if given. Use one item from voice.notes.proof if it fits.
4. The ask.

How it sounds:
- One person writing to another. Read it aloud: if you would not say the sentence across a table, rewrite it.
- Short sentences, one idea each, with normal joining words. Vary their length.
- Use the concrete noun: "your 140 store managers", not "your workforce"; "a two hour session", not "a solution".
- Say each thing once. Cut any sentence that could be sent unchanged to another company.
- No hype, no flattery, no false urgency, no rhetorical questions, no "not X but Y" contrasts, no lists of three for effect, no dashes as punctuation, no exclamation marks, no emojis.
- Do not tell the reader what they already know about their own company at length: one clause is enough.

What you may say about the sender: only what is in voice.notes.offer, voice.notes.proof, the voice examples, the hook or whatWeSell. whatWeSell is an internal note on the kind of customer the sender looks for. Use it to understand the offer, but never repeat its wording, deal sizes, prices or client names. If no proof is given, claim none. If voice.notes.offer is missing, say in general terms what the sender does, with no length, format, price or deliverable, because none has been confirmed.

Example of the rhythm, for an invented company. Never reuse its facts or phrases:
"Hi Devika, I read that Solstice is giving 140 store managers an AI assistant for staffing plans in February. I'd guess the hard part is the first month, when half of them go back to the old spreadsheet. I run a half day session where managers build next week's plan with the tool, using their own store's numbers. Would it help to see the outline?"

Which instruction wins when they differ: feedback notes first, then the user's voice notes and examples, then the hook, then these rules. Rules on facts always apply.`;

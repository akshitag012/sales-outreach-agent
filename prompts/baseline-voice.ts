import type { VoiceNotes } from "@/lib/types";

/**
 * The baseline voice: how every outreach message sounds until it is changed here. It applies to every account and
 * every outreach type (first email, first LinkedIn message, a note to someone contacted before, and each follow up).
 *
 * What a user saves on the Voice page, learns from their own emails or gives as feedback wins over the baseline,
 * field by field. The banned words and patterns below are also checked in code (lib/voice-lint.ts), so a draft that
 * uses one is rewritten before anyone sees it.
 *
 * To change the baseline for everyone, edit this file and raise BASELINE_VOICE_VERSION. The version is part of the
 * draft writer prompt versions, so llm_calls and eval runs record which baseline wrote each draft.
 */
export const BASELINE_VOICE_VERSION = "baseline-v1.1";

/** Default voice notes (V5). Shown on the Voice page for the user to edit. */
export const BASELINE_VOICE: VoiceNotes = {
  opening: "Hi and their first name, then straight to what happened at their company. No introduction and no compliment first.",
  length: "Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences. Follow ups shorter than the first message.",
  tone: "Like a note to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words. Real numbers and real names over adjectives.",
  ask: "One easy question they can answer in a line, such as whether 20 minutes next week would be useful.",
  avoid: [
    "I hope this finds you well",
    "I came across your profile",
    "I wanted to reach out",
    "Just checking in",
    "Congratulations on your impressive growth",
    "Leverage, unlock, streamline, seamless, transform, empower",
  ],
};

/** Words a draft never uses. Matched whole word, any case. lib/voice-lint.ts reads this list. */
export const BANNED_WORDS = [
  "unlock", "unlocks", "unlocking", "delve", "leverage", "leveraging", "utilize", "utilise", "harness", "streamline", "streamlined",
  "elevate", "empower", "empowering", "unpack", "deep dive", "dive in", "quietly", "deeply", "fundamentally", "remarkably",
  "arguably", "seamless", "seamlessly", "truly", "synergy", "synergies", "paradigm", "tapestry", "robust",
  "game changer", "game changing", "game-changing", "cutting edge", "cutting-edge", "transformative", "holistic",
  "move the needle", "sweet spot", "secret sauce", "north star", "touch base", "circle back", "just checking in", "bumping this",
  "i hope this finds you well", "i hope this email finds you well", "i came across your profile", "i wanted to reach out",
  "i'm reaching out", "i am reaching out", "here's the thing", "worth noting", "that said", "excited to", "thrilled to",
];

/** The writing rules under every voice, for first messages and follow ups. The user's own notes win on style. */
export const VOICE_FOUNDATION = `Baseline voice ${BASELINE_VOICE_VERSION}.

How a first message is built, in this order:
1. What happened at their company, stated plainly as news you read.
2. Why that made you write: one thing that tends to be hard for someone in their job at that moment. This is your experience or a question, never a claim about their company. Write "that usually means..." or "I'd guess...", and only once.
3. What you do about it, in one concrete sentence: what happens, for whom, how long. Use voice.notes.offer if given. Use one item from voice.notes.proof if it fits.
4. The ask.

How each outreach type differs:
- First email: a subject of 3 to 7 words that names their news or the offer in plain words. No question marks, no clickbait, no "Quick question", no first name in the subject.
- First LinkedIn message: parts 1, 3 and 4 only, in 2 or 3 sentences. No subject and no link.
- Someone you have emailed or met before: the first clause names that contact with its month ("We spoke in March about..."). Never write as if this is the first contact.
- Follow up 1: one clause pointing back to your first note, then one new fact. Prefer an example from voice.notes.proof; without proof, one concrete detail of how the offer works. Shorter than the first message.
- Follow up 2: a different benefit from the earlier messages, for the same person. Two or three sentences.
- Follow up 3: name the likely objection (time, effort on their side, price, timing) and answer it in one sentence, then make the ask easier, such as a yes or no question or whether someone else owns this. No guilt and no "last chance".
- LinkedIn follow up: one or two sentences with one new point. Never paste the email.

How it sounds:
- One person writing to another. Read it aloud: if you would not say the sentence across a table, rewrite it.
- Short sentences, one idea each, with normal joining words. Vary their length.
- Use the concrete noun: "your 140 store managers", not "your workforce"; "a two hour session", not "a solution".
- A number beats an adjective. If you do not have the number, leave the adjective out.
- Say each thing once. Cut any sentence that could be sent unchanged to another company.
- Do not tell the reader what they already know about their own company at length: one clause is enough.

Never write:
- These words or phrases: ${BANNED_WORDS.join(", ")}.
- Contrasts of the form "not X but Y", "it's not X, it's Y", or "X isn't about Y". Say what the thing is.
- Questions you answer yourself ("The result? ..."), rhetorical questions, or more than one question in the message, unless the hook asks for questions (such as a quiz).
- Claims about what "most companies" or "everyone" does. Talk about this company or your own experience.
- Dashes as punctuation (use a comma, a full stop or brackets), exclamation marks, emojis, bold text or bullet points.
- Flattery, hype or false urgency.

What you may say about the sender: only what is in voice.notes.offer, voice.notes.proof, the voice examples, the hook or whatWeSell. whatWeSell is an internal note on the kind of customer the sender looks for. Use it to understand the offer, but never repeat its wording, deal sizes, prices or client names. If no proof is given, claim none. If voice.notes.offer is missing, say in general terms what the sender does, with no length, format, price or deliverable, because none has been confirmed.

Example of the rhythm, for an invented company. Never reuse its facts or phrases:
"Hi Devika, I read that Solstice is giving 140 store managers an AI assistant for staffing plans in February. I'd guess the hard part is the first month, when half of them go back to the old spreadsheet. I run a half day session where managers build next week's plan with the tool, using their own store's numbers. Would it help to see the outline?"

Which instruction wins when they differ: feedback notes first, then the user's voice notes and examples, then the hook, then this baseline. Rules on facts always apply.`;

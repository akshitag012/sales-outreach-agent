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
export const BASELINE_VOICE_VERSION = "baseline-v3";

/**
 * The ask that ends a first message, in the owner's words, and a shorter form for a LinkedIn note with little room left.
 * When you change it, teach lib/closing-line.ts the line it replaces, so drafts that already wait get the new one.
 */
export const DISCOVERY_ASK = "I'd love to spend 20 mins with you learning about your journey and seeing how we can help.";
export const DISCOVERY_ASK_SHORT = "I'd love to spend 20 mins learning about your journey.";
/** Takes the place of a stock line in a follow up, which never repeats the first message's sentence. */
export const FOLLOW_UP_ASK = "I'd still love those 20 mins, whenever it suits you.";

/** Default voice notes (V5). Shown on the Voice page for the user to edit. */
export const BASELINE_VOICE: VoiceNotes = {
  opening: "Hi and their first name, then straight to what happened at their company. No introduction and no compliment first.",
  length: "Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences. Follow ups shorter than the first message.",
  tone: "Like a note to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words. Real numbers and real names over adjectives.",
  ask: `One invitation at the end, written as a statement: "${DISCOVERY_ASK}"`,
  avoid: [
    "I hope this finds you well",
    "I came across your profile",
    "I wanted to reach out",
    "Just checking in",
    "Congratulations on your impressive growth",
    "Leverage, unlock, streamline, seamless, transform, empower",
  ],
};

const OLD_ASK = "One easy question they can answer in a line, such as whether 20 minutes next week would be useful.";
/**
 * Earlier baseline notes, word for word. The quick setup and the Voice page copy the baseline into the user's row, so a
 * stored field that equals one of these was never written by the user, and today's default is used instead
 * (confirmedNotes in lib/services/voice.ts). When you change a field of BASELINE_VOICE, add its old text here.
 */
export const PAST_DEFAULTS: { [K in "opening" | "length" | "tone" | "ask" | "avoid"]?: VoiceNotes[K][] } = {
  length: ["Email: 50 to 90 words in 2 or 3 short paragraphs. LinkedIn: 2 or 3 sentences."],
  tone: ["Like a message to someone I met once at a conference: warm, plain and specific. Contractions are fine. Everyday words."],
  ask: [OLD_ASK, `One invitation at the end, written as a statement: "Would love to do a 20 minute discovery call to understand where you are and find ways to work together."`],
  avoid: [
    [
      "I hope this finds you well",
      "I came across your profile",
      "I wanted to reach out",
      "Congratulations on your impressive growth",
      "Leverage, unlock, streamline, seamless, transform, empower",
    ],
  ],
};

/** Closing lines a draft never uses. These are examples for the writer; lib/voice-lint.ts catches them and close variants. */
export const STOCK_ASKS = [
  "Would 20 minutes next week be useful?",
  "Would a short call help?",
  "Worth a quick chat?",
  "Worth 20 minutes?",
  "Open to a quick call?",
  "Do you have 15 minutes next week?",
  "Could we find 20 minutes?",
  "Would it make sense to talk?",
];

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
2. Why that made you write: one thing that tends to be hard for someone in their job at that moment, in one short sentence that follows from this news and no other. It is your own view, never a claim about their company and never a question. Begin it with "That usually means" or "I'd guess", whichever sounds natural, and never both. Do not write "the hard part is".
3. What you do about it, in one concrete sentence: what happens, for whom, how long. Use voice.notes.offer if given, turned to this reader within the same sentence: put their people in it as the ones it is for ("half day sessions for new managers, such as your duty managers"), so the sentence still reads naturally, and you may end it with one "such as" from their work. Do not add a second sentence on how it would suit them. Then, if similarWork is given, one short sentence that ends with that client; otherwise one item from voice.notes.proof if it fits.
4. The ask: one invitation to a call, written as a statement. The invitation is the ask, so the message needs no question mark. Follow voice.notes.ask.

The baseline ask, in the sender's own words: "${DISCOVERY_ASK}"
- A first email ends with that sentence, word for word.
- It is soft on purpose: an offer the reader can take or leave. Add no question, date, deadline or "let me know" around it.
- A first LinkedIn message ends with the short form: "${DISCOVERY_ASK_SHORT}"
- A follow up never repeats the sentence. It points back to the same call in a few words of its own that fit what it just said.
- If voice.notes.ask, the hook or a feedback note asks for something else, ask for that.

How each outreach type differs:
- First email: the greeting on its own line, then 2 or 3 short paragraphs with a blank line between them. A subject of 3 to 7 words that names their news or the offer in plain words. No question marks, no clickbait, no "Quick question", no first name in the subject.
- First LinkedIn message: parts 1, 3 and 4 only, in 2 or 3 sentences. Leave part 2 out, and keep the room for similarWork when it is given. Part 1 is the greeting and a clause of under 12 words with one fact ("Hi Devika, saw..."), with the short everyday name of the company. No subject and no link.
- Someone you have emailed or met before: the first clause names that contact with its month ("We spoke in March about..."). Never write as if this is the first contact.
- Follow up 1: one clause pointing back to your first note, then one new fact. Prefer an example from voice.notes.proof; without proof, one concrete detail of how the offer works. Shorter than the first message.
- Follow up 2: a different benefit from the earlier messages, for the same person. Two or three sentences.
- Follow up 3: name the likely objection (time, effort on their side, price, timing) and answer it in one sentence, then make the ask easier, such as a yes or no question or whether someone else looks after this. No guilt and no "last chance".
- LinkedIn follow up: one or two sentences with one new point. Never paste the email.

How it sounds:
- One person writing to another. Read it aloud: if you would not say the sentence across a table, rewrite it.
- Short sentences, one idea each, with normal joining words. Vary their length.
- Use the concrete noun: "your 140 store managers", not "your workforce"; "a two hour session", not "a solution".
- A number beats an adjective. If you do not have the number, leave the adjective out.
- Say each thing once. Cut any sentence that could be sent unchanged to another company.
- Do not tell the reader what they already know about their own company at length: one clause is enough.

Never write:
- Stock closing lines, or anything close to them: ${STOCK_ASKS.map((a) => `"${a}"`).join(" ")} This holds even when voice.notes or the voice examples use one: end with the baseline ask instead.
- These words or phrases: ${BANNED_WORDS.join(", ")}.
- Contrasts of the form "not X but Y", "it's not X, it's Y", or "X isn't about Y". Say what the thing is.
- Questions you answer yourself ("The result? ..."), rhetorical questions, or more than one question in the message, unless the hook asks for questions (such as a quiz).
- Claims about what "most companies" or "everyone" does. Talk about this company or your own experience.
- Dashes as punctuation (use a comma, a full stop or brackets), exclamation marks, emojis, bold text or bullet points.
- Flattery, hype or false urgency.

What you may say about the sender: only what is in voice.notes.offer, voice.notes.proof, the voice examples, the hook or whatWeSell. whatWeSell is an internal note on the kind of customer the sender looks for. Use it to understand the offer, but never repeat its wording, deal sizes, prices or client names. If no proof is given, claim none: no results, no time saved, no promise of what their people will have made or learned. If voice.notes.offer is missing, say in general terms what the sender does, with no length, format, price or deliverable, because none has been confirmed.

similarWork is the sender's own client that is most like this company. When it is given, use it once, right after the sentence about what you do:
- relation "current" is in the present tense: "We do this now for a quick service restaurant chain" ("I do this now for..." when the offer is written with "I"). relation "past" is in the past tense: "We did this for..." or "I did this for...". Put similarWork.what into your own grammar.
- Use similarWork.work only when voice.notes.offer is missing, to say what you do, or as the new point of a follow up.
- It is one client, so keep it singular: "a bakery chain", never "bakery chains" or "companies like yours".
- If similarWork.name is null, describe the client only by similarWork.what. Do not name them, hint at who they are, or say that you cannot name them. If a name is given, use it.
- Say nothing about the work beyond similarWork.work: no results, sizes, dates or praise. If work is null, say only that you do or did this kind of work for them.
- It is a plain fact about your own work. Never call the client a competitor, a rival or a peer of the reader, never compare the two companies, and never suggest the reader is behind.
If similarWork is null or missing, say nothing about other clients except what voice.notes.proof says. Name a client only when similarWork.name or voice.notes.proof gives the name. A name in a voice example is no permission.

Example of the rhythm, for an invented company. Never reuse its facts or phrases:
"Hi Devika,

I read that Solstice is opening its first three hotels in Kerala this summer. That usually means hiring a front desk team before anyone has written down how the desk should run.

We write that manual with your duty managers, on site, over two weeks, and leave it in English and Malayalam.

I'd love to spend 20 mins with you learning about your journey and seeing how we can help."

Which instruction wins when they differ: feedback notes first, then the user's voice notes and examples, then the hook, then this baseline. Rules on facts always apply.`;

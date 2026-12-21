/**
 * Separates what a source reported from what the model concluded from it. The research prompt asks for the two apart,
 * but models still mix them ("raised a Series B, so it likely needs onboarding help"), so the app checks too.
 */
const INFERENCE = new RegExp(
  [
    "\\b(?:likely|probably|possibly|perhaps|presumably|maybe|may|might|could|should|would)\\b",
    "\\b(?:suggest|impl|indicat)(?:s|ies|es|ing|ying)\\b",
    "\\b(?:seems?|appears?) (?:to|like|that)\\b",
    "\\b(?:needs?|requires?) (?:to|for|a|an|help|new|more|support|training)\\b",
    "\\b(?:good|great|ideal|natural|strong|right|perfect) (?:fit|time|moment|match|candidate|opportunity)\\b",
    "\\b(?:is|makes? (?:it|this|them)) (?:timely|ideal|relevant)\\b",
    "\\bopportunity (?:for|to)\\b",
  ].join("|"),
);
/** A conclusion tacked on to a fact: ", so ...", ", which means ...", ", suggesting ...". */
const TAIL = /(?:,|;| -) (?:and )?(?:so(?! (?:that|far|called)\b)|which (?:means|suggests|implies|indicates|signals|makes|likely|could|may|might|should)|suggesting|implying|indicating|signalling|signaling|meaning|making (?:it|this|them))\b/;
/** The source itself said it: "the company said it may open two more offices". */
const REPORTED = /\b(?:said|says|told|announced|according to|reported|reports|stated|confirmed|plans?|expects?)\b/i;

const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z"'“])|\n+/).map((s) => s.trim()).filter(Boolean);
const asSentence = (s: string) => {
  const t = s.trim().replace(/[,;]$/, "");
  const end = /[.!?]["'”]?$/.test(t) ? t : `${t}.`;
  return end.charAt(0).toUpperCase() + end.slice(1);
};

/** "suggesting a hiring push" reads as a fragment once it is cut from its sentence. */
const VERB: Record<string, string> = { suggesting: "suggests", implying: "implies", indicating: "indicates", signalling: "signals", signaling: "signals", meaning: "means", making: "makes" };
const standAlone = (s: string) => s.replace(/^which /, "This ").replace(/^(\w+ing) /, (all, v: string) => (VERB[v] ? `This ${VERB[v]} ` : all));

const isGuess = (s: string) => {
  const m = INFERENCE.exec(s);
  return !!m && !REPORTED.test(s.slice(0, m.index));
};

/** `fact` is what the source reported, `guess` the rest. Either can be null. Safe to run again on its own fact. */
export function splitClaims(text: string): { fact: string | null; guess: string | null } {
  const facts: string[] = [];
  const guesses: string[] = [];
  for (const s of sentences(text)) {
    const tail = TAIL.exec(s);
    const head = tail ? s.slice(0, tail.index) : s;
    if (isGuess(head)) {
      guesses.push(s);
    } else if (tail) {
      facts.push(asSentence(head));
      guesses.push(asSentence(standAlone(s.slice(tail.index).replace(/^(?:,|;| -) (?:and )?(?:so )?/, ""))));
    } else {
      facts.push(s);
    }
  }
  return { fact: facts.join(" ") || null, guess: guesses.join(" ") || null };
}

/** A lead's reason as it should be shown and used. Leads stored before the two were kept apart are split here. */
export function reasonOf(lead: { reason: string | null; reasonGuess: string | null }): { fact: string | null; guess: string | null } {
  if (!lead.reason || lead.reasonGuess) return { fact: lead.reason, guess: lead.reasonGuess };
  return splitClaims(lead.reason);
}

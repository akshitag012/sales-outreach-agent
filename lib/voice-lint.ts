import { BANNED_WORDS } from "@/prompts/baseline-voice";

/**
 * Baseline voice checks that need no model. Run on the text the model wrote, before the app adds the sign off
 * (the LinkedIn sign off is " - FirstName", which would otherwise count as a dash).
 * Each problem is one short sentence the writer can fix on its retry.
 */
export function voiceProblems(subject: string | null, body: string, extraAvoid: string[] = [], o: { hook?: boolean } = {}): string[] {
  const text = `${subject ?? ""}\n${body}`;
  const lower = text.toLowerCase().replace(/[‘’]/g, "'");
  const out: string[] = [];

  const phrases = [...BANNED_WORDS, ...extraAvoid.flatMap(splitAvoid)];
  const hits = [...new Set(phrases.filter((p) => p && new RegExp(`(^|[^a-z'])${escape(p.toLowerCase())}($|[^a-z'])`).test(lower)))];
  if (hits.length) out.push(`Remove these words or phrases: ${hits.map((h) => `"${h}"`).join(", ")}.`);

  if (/[—–]|\s-\s|\s--\s/.test(text)) out.push("Use no dashes as punctuation. Use a comma, a full stop or brackets.");
  if (text.includes("!")) out.push("Remove the exclamation marks.");
  if (/\p{Extended_Pictographic}/u.test(text)) out.push("Remove the emojis.");
  if (/\*\*|^\s*[-*•]\s/m.test(body)) out.push("Plain text only: no bold and no bullet points.");
  // Only the clear forms: "it's not X, it's Y", "not just X, but Y", "X isn't about Y". "Not sure, but" is fine.
  if (/\b(it'?s|it is|this is|that'?s) not [^.?]{1,50}[.,;] (it'?s|it is|this is|that'?s)\b/i.test(lower) || /\bnot (just|only|simply) [^.?]{1,50},? but\b/i.test(lower) || /\b(isn'?t|is not) about\b/i.test(lower)) {
    out.push('Rewrite the "not X but Y" contrast as a plain statement of what it is.');
  }
  // A hook (such as a quiz) is the user's own instruction and wins over the baseline's one question rule.
  const questions = (body.match(/\?/g) ?? []).length;
  if (questions > 1 && !o.hook) out.push(`Ask one question only; this draft asks ${questions}.`);
  if (subject && subject.includes("?")) out.push("The subject should not be a question.");
  return out;
}

/** Voice notes "avoid" entries can be a phrase or a comma separated list of words. */
function splitAvoid(entry: string): string[] {
  const e = entry.trim().replace(/^["']|["']$/g, "");
  return e.includes(",") && e.split(",").every((w) => w.trim().split(/\s+/).length <= 3) ? e.split(",").map((w) => w.trim()) : [e];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

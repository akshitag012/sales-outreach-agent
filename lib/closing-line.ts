import { LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { stockAsk } from "@/lib/voice-lint";
import { DISCOVERY_ASK, DISCOVERY_ASK_SHORT, FOLLOW_UP_ASK } from "@/prompts/baseline-voice";

/** The baseline's own closing line until 28 Dec 2026, with whatever the writer added to it. */
const EARLIER = /^(?:would|i['’]d|i would) love to do a 20[ -]min(?:ute)?s? discovery call\b/i;
/** Any wording of today's closing line. */
const TODAY = /\bi['’]d love to spend 20 min(?:ute)?s\b/i;
/** A sentence that says something before it gets to the question: "We run half day sessions for managers, would 20 minutes help?" */
const SAYS_MORE = /^(?!(?:if|when|since|as|and|so|but)\b)(.{25,}?)[,;:]\s+(?:and |so |but )?(?=(?:would|could|can|do|does|is|are|worth|open|let me know)\b)/i;

const stale = (sentence: string) => EARLIER.test(sentence) || stockAsk(sentence) !== null;

/**
 * Puts today's closing line where a draft has a stock one ("Would 20 minutes next week be useful?") or the baseline's
 * earlier one. Asking the writer to change it is not enough: a draft that failed twice was still shown with the old line.
 * Text without such a line comes back as it is.
 */
export function freshAsk(body: string, channel: "email" | "linkedin", first = true): string {
  // Sentences at even places, the space or line break after each at odd places.
  const parts = body.split(/((?<=[.?!])\s+|\n+)/);
  let have = TODAY.test(body);
  let changed = false;
  for (let i = 0; i < parts.length; i += 2) {
    if (!stale(parts[i]!)) continue;
    changed = true;
    const kept = SAYS_MORE.exec(parts[i]!)?.[1];
    const ask = have ? "" : first ? (channel === "linkedin" ? DISCOVERY_ASK_SHORT : DISCOVERY_ASK) : FOLLOW_UP_ASK;
    have = true;
    parts[i] = [kept && !stale(`${kept}.`) ? `${kept}.` : "", ask].filter(Boolean).join(" ");
    if (!parts[i] && i > 0) parts[i - 1] = "";
  }
  if (!changed) return body;
  return parts.join("").trim();
}

const SHORT = new RegExp(DISCOVERY_ASK_SHORT.replace(/[.]/g, "\\.").replace("'", "['’]"));

/** LinkedIn notes end with the short form of the closing line, so they fit. Where the whole sentence fits too, it is used. */
export function wholeAsk(body: string): string {
  const whole = body.replace(SHORT, DISCOVERY_ASK);
  return whole.length < LINKEDIN_MAX_CHARS ? whole : body;
}

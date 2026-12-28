import { LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { signOff, stripSignOff, type Sender } from "@/lib/signature";
import { DISCOVERY_ASK, DISCOVERY_ASK_SHORT, FOLLOW_UP_ASK } from "@/prompts/baseline-voice";

type Channel = "email" | "linkedin";

const TIME = "(?:15|20|30|fifteen|twenty|thirty)[ -]?min(?:ute)?s?";
const SLOT = `(?:(?:an? )?(?:quick |short |brief )?${TIME}(?: (?:call|chat|conversation|meeting))?|half an hour|a (?:quick|short|brief) (?:call|chat|conversation|meeting))`;
/** The rest of the question. A full stop in it may belong to "10 a.m." or a link, so such a sentence is left alone. */
const REST = "[^.?!\\n]{0,90}(?:\\?|(?=[^\\S\\n]*(?:\\n|$)))";

/**
 * The stock questions, each from its first word to its question mark, and the baseline's own closing line until 28 Dec
 * 2026. These are far fewer than the ones lib/voice-lint.ts reports: only sentences that say nothing but the ask, so
 * nothing of the user's is lost when code replaces them. The writer is asked to change the others.
 */
const OLD_ASKS = [
  `(?:would|i['’]d|i would) love to do a 20[ -]min(?:ute)?s? discovery call to understand where you are\\b[^?!\\n]{0,120}? and find ways to work together\\b\\.?`,
  `would ${SLOT}(?: [a-z0-9 ]{1,30}?)? (?:be (?:useful|helpful|worthwhile|worth it|of interest|of use|possible)|help|work|suit you|make sense)\\b${REST}`,
  `(?:would you be |are you )?(?:open to|up for|free for|worth) ${SLOT}\\b${REST}`,
  `(?:do you have|(?:could|can) (?:we find|you spare|i have|i get)) ${SLOT}\\b${REST}`,
  `would it (?:make sense|be (?:useful|helpful|worth it)) to (?:talk|chat|speak|meet|have ${SLOT})\\b${REST}`,
];
/** An ask starts a sentence, or follows a comma or a joining word. Anywhere else it is part of what the sentence says. */
const OLD_ASK = new RegExp(`(?<=^|[\\n.?!:;,]\\s*|[,;] (?:and|so|but|or) )(?:${OLD_ASKS.join("|")})`, "gi");
/** Any wording of today's closing line, or of the one for follow ups. */
const TODAY = /\bi['’]d (?:love to spend|still love those) 20 min(?:ute)?s\b/i;
/** "Hi Anika, we run half day sessions, " can stand on its own. "If it fits, " cannot. */
const STATEMENT = /^(?:(?:hi|hello|hey|dear)\b[^,\n]*,\s*)?(?:we|i|our|my|we['’]ve|i['’]ve|we['’]re|i['’]m)\b.*,\s*$/i;

/**
 * Puts today's closing line where a draft has a stock one ("Would 20 minutes next week be useful?") or the baseline's
 * earlier one. Asking the writer to change it is not enough: a draft that failed twice was still shown with the old line.
 * Only the question goes. The rest of its sentence, and text without such a question, stay as they are.
 */
export function freshAsk(body: string, channel: Channel, first = true, ask = first ? (channel === "linkedin" ? DISCOVERY_ASK_SHORT : DISCOVERY_ASK) : FOLLOW_UP_ASK): string {
  const found = [...body.matchAll(OLD_ASK)];
  if (!found.length) return body;
  let have = TODAY.test(body);
  let out = "";
  let at = 0;
  for (const m of found) {
    let before = body.slice(at, m.index);
    const sentence = /[^.?!\n]*$/.exec(before)![0];
    if (!have) {
      if (STATEMENT.test(sentence.trimStart())) before = before.replace(/,\s*$/, ". ");
      out += before + ask;
      have = true;
    } else if (!sentence.trim()) {
      // The invitation is there already, so a second question goes, with the space before it.
      out += before.trimEnd();
    } else {
      out += before + m[0];
    }
    at = m.index + m[0].length;
  }
  return out + body.slice(at);
}

const SHORT = new RegExp(DISCOVERY_ASK_SHORT.replace(/[.]/g, "\\.").replace("'", "['’]"));

/** LinkedIn notes end with the short form of the closing line, so they fit. Where the whole sentence fits too, it is used. */
export function wholeAsk(body: string): string {
  const whole = body.replace(SHORT, DISCOVERY_ASK);
  return whole.length < LINKEDIN_MAX_CHARS ? whole : body;
}

/**
 * The same for a draft as it is stored, with its sign off. The user's signature is theirs: "Do you have 15 minutes?" with
 * a booking link stays. `short` uses the short form in an email too.
 */
export function freshDraft(text: string, o: { channel: Channel; first: boolean; sender: Sender; company: string | null }, short = false): string {
  const own = signOff(o.channel, o.sender);
  const message = own && text.endsWith(own) ? text.slice(0, -own.length) : stripSignOff(text, o.sender, o.company);
  // Without the sign off the text may end differently than it is stored. Then the whole text is read.
  const head = text.startsWith(message) ? message : text;
  const fresh = freshAsk(head, o.channel, o.first, short && o.first ? DISCOVERY_ASK_SHORT : undefined);
  if (fresh === head) return text;
  const whole = fresh + text.slice(head.length);
  return o.channel === "linkedin" ? wholeAsk(whole) : whole;
}

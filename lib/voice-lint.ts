import { BANNED_WORDS } from "@/prompts/baseline-voice";

/**
 * Baseline voice checks that need no model. Run on the text the model wrote, before the app adds the sign off
 * (the LinkedIn sign off is " - FirstName", which would otherwise count as a dash).
 * Each problem is one short sentence the writer can fix on its retry.
 */
export function voiceProblems(subject: string | null, body: string, extraAvoid: string[] = [], o: { hook?: boolean; company?: string | null } = {}): string[] {
  const text = `${subject ?? ""}\n${body}`;
  const lower = text.toLowerCase().replace(/[‘’]/g, "'");
  const out: string[] = [];

  const phrases = [...BANNED_WORDS, ...extraAvoid.flatMap(splitAvoid)];
  const hits = [...new Set(phrases.filter((p) => p && new RegExp(`(^|[^a-z'])${escape(p.toLowerCase())}($|[^a-z'])`).test(lower)))];
  if (hits.length) out.push(`Remove these words or phrases: ${hits.map((h) => `"${h}"`).join(", ")}.`);

  const stock = stockAsk(text);
  if (stock) out.push(`Replace the stock line "${stock}". Invite them to a call in a plain sentence, as a statement.`);
  if (/\b(?:for|with) (?:one of )?your (?:\w+ )?(?:competitors?|rivals?)\b(?! (?:analysis|research|tracking|data|prices|pricing))|\b(?:competitors?|rivals?) of yours\b/.test(lower)) {
    out.push("Do not call a client their competitor. Say what kind of company it is.");
  }

  if (/[—–]|\s-\s|\s--\s/.test(text)) out.push("Use no dashes as punctuation. Use a comma, a full stop or brackets.");
  // A company may have one in its name ("Yum! Foods"), and the draft may use only that part of it.
  const own = o.company?.includes("!") ? [o.company, ...o.company.split(/\s+/).filter((w) => w.includes("!"))] : [];
  if (own.reduce((t, name) => t.replaceAll(name, ""), text).includes("!")) out.push("Remove the exclamation marks.");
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

/* ---------- Stock closing lines ---------- */

const TIME = "(?:(?:\\d{1,2}|ten|fifteen|twenty|thirty|a few|a couple of|some)(?: (?:to|or) (?:\\d{1,2}|fifteen|twenty|thirty))? (?:minutes?|mins?)|half an hour|an hour)";
const MOD = `(?:(?:quick|short|brief|little|informal|casual|friendly|first|intro|introductory|discovery|exploratory|phone|video|zoom|${TIME})(?: and |, | ))`;
const MEET = `(?:(?:an? |another )${MOD}*|${MOD}+)(?:call|chat|conversation|catch ?up|meeting|sync|demo|zoom)`;
/** An amount of time or a kind of meeting: "20 minutes", "a quick call", "a short 15 minute chat". */
const SLOT = `(?:${TIME}|${MEET})`;
const TALK = "(?:talk|talking|chat|chatting|connect|connecting|speak|speaking|meet|meeting|catch up|catching up)";
const START = "(?:^|[.?!] |\\n)";
const USEFUL = "(?:(?:be )?(?:\\w+ )?(?:useful|helpful|valuable|worthwhile|worth|of (?:use|help|interest|value)|good|ok|okay|possible|convenient|handy|welcome|interesting)|help|make sense|work|suit|fit|interest you|appeal)";

/**
 * The closing lines people have read in a hundred sales emails (STOCK_ASKS in prompts/baseline-voice.ts, and close
 * variants). They all ask whether a slot is worth having. The baseline ask, "Would love to do a 20 minute discovery
 * call to ...", is an invitation and matches none of them.
 */
const STOCK_PATTERNS = [
  // "Would 20 minutes next week be useful", "Does a short call make sense", "Let me know if a quick call would help"
  `(?:\\b(?:would|could|might|will)|${START}(?:do|does|is)) ${SLOT}\\b[^.?!\\n]{0,80}?\\b${USEFUL}\\b`,
  `\\b(?:if|whether) ${SLOT}\\b[^.?!\\n]{0,60}?\\b(?:${USEFUL}|helps|works|suits|makes sense|is (?:useful|helpful|of interest))\\b`,
  // "Worth a quick chat", "worth 20 minutes"
  `\\bworth (?:your |having |doing |setting up |grabbing |booking |scheduling |finding )?(?:${SLOT}|talking|chatting|meeting)\\b`,
  // "Open to a quick call", "are you free for 15 minutes"; "I'm free for a call on Tuesday" is an offer, not a stock ask
  `(?<!\\b(?:i'm|we're|i am|we are) (?:still )?)\\b(?:open to|open for|up for|free for|free to|available for|game for|keen to|keen on) (?:having |doing |setting up |scheduling |jumping on |hopping on |grabbing |finding )?(?:${SLOT}|${TALK})\\b`,
  `\\binterest(?:ed)? in (?:having |doing )?(?:${SLOT}|${TALK})\\b`,
  // "Do you have 15 minutes", "Could we find 20 minutes", "Can I grab half an hour"
  `\\b(?:do|would|could|can|might|may|shall|should) (?:you|we|i) (?:possibly |maybe |perhaps |please )?(?:have|spare|find|grab|get|steal|borrow|do|take|book|set aside|set up|schedule|arrange|make|squeeze in|jump on|hop on|meet for|talk for|speak for|chat for)(?: time for)? ${SLOT}\\b`,
  `\\b(?:do|would) you have (?:any |some |a bit of )?time(?: (?:for|to|next|this)\\b|\\?)`,
  `${START}(?:got|have|any chance of|how about|what about|maybe|perhaps|fancy|care for|time for|can i have) ${SLOT}\\b`,
  // "Hop on a call", and "quick call" in any sentence
  `\\b(?:hop|hopping|jump|jumping|get) on(?:to)? ${MEET}\\b`,
  "\\b(?:quick|brief) (?:call|chat|sync|catch ?up|zoom|intro)\\b",
  // "20 minutes next week?" on its own
  `(?:^|[.?!,:] |\\n)${SLOT}(?: [^.?!\\n]{0,60})?\\?`,
  // "Would it make sense to talk", "Would it be useful to spend 20 minutes on this"
  `\\bwould it (?:be (?:\\w+ )?\\w+|help|make sense) (?:to|if we|for us to) [^.?!\\n]{0,60}?\\b(?:${SLOT}|${TALK})\\b`,
].map((p) => new RegExp(p));

/** The stock closing line in a draft, as it is written there, or null. */
export function stockAsk(text: string): string | null {
  const plain = text
    .toLowerCase()
    .replace(/[‘’]/g, "'")
    .replace(/(\d)\s*[-–]\s*(\d)/g, "$1 to $2")
    .replace(/(\w)-(?=\w)/g, "$1 ")
    .replace(/[^\S\n]+/g, " ")
    .replace(/ ?\n ?/g, "\n");
  for (const p of STOCK_PATTERNS) {
    const m = p.exec(plain);
    if (m) return m[0].replace(/^[.?!,:\s]+|[?\s]+$/g, "");
  }
  return null;
}

/** Voice notes "avoid" entries can be a phrase or a comma separated list of words. */
function splitAvoid(entry: string): string[] {
  const e = entry.trim().replace(/^["']|["']$/g, "");
  return e.includes(",") && e.split(",").every((w) => w.trim().split(/\s+/).length <= 3) ? e.split(",").map((w) => w.trim()) : [e];
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

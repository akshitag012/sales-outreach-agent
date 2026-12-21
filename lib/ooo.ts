/**
 * Out of office replies (T6b): spotting an auto reply, and reading the date the person is back.
 *
 * An auto reply is recognised by its headers or its subject, never by the text alone: "I'm out next week, call me on
 * Monday" can be a person writing. When unsure, the message counts as a reply, which stops the sequence.
 */
import type { MessageMeta } from "@/lib/google/types";

/** How long to wait when an out of office reply gives no return date. */
export const DEFAULT_AWAY_DAYS = 7;
const MAX_AWAY_DAYS = 366;
const DAY = 86_400_000;

const AUTO_SUBJECT =
  /^\s*(?:\[?external\]?:?\s*)?(?:automatic reply|auto(?:matic|mated)?[- ]?(?:reply|response|responder)|out of (?:the )?office|ooo\b|away from (?:the )?office|(?:i am |i'm )?(?:currently )?on (?:\w+ )?(?:leave|vacation|holiday)\b|vacation (?:reply|response)|abwesenheit|réponse automatique|respuesta automática|risposta automatica|automatisch antwoord)/i;
const BOUNCE = /mailer-daemon|postmaster@/i;
const LEFT = /\b(?:no longer (?:with|works?|working|employed|at|part of)|(?:has|have) left (?:the )?(?:company|organi[sz]ation|firm|bank|team|role))\b/i;

/** An automatic answer from the lead. Delivery failures are not included. */
export function isAutoReply(m: Pick<MessageMeta, "from" | "subject" | "autoReply">): boolean {
  if (BOUNCE.test(m.from)) return false;
  return !!m.autoReply || AUTO_SUBJECT.test(m.subject);
}

/** The auto reply says the person does not work there any more, so there is nobody to wait for. */
export const saysLeft = (text: string) => LEFT.test(ownText(text));

/** Away when the first day back is still to come. Both are yyyy-mm-dd in the user's time zone. */
export const isAway = (until: string | null | undefined, today: string) => !!until && until > today;

/** Cuts the quoted original, whose dates are ours. */
function ownText(text: string) {
  const cut = text.search(/^\s*>|^\s*On .{5,200}wrote:|^-{2,}\s*Original Message|^_{10,}|^From: /im);
  return cut > 0 ? text.slice(0, cut) : text;
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const M = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\b\\.?";
const D = "\\d{1,2}(?:st|nd|rd|th)?";
const DASH = "(?:-|–|—|to|through|until|till)";
const DATE = new RegExp(
  [
    "\\b(?<iy>\\d{4})-(?<im>\\d{2})-(?<id>\\d{2})\\b",
    // "December 24-31": the end of the range
    `\\b(?<rm>${M})\\s+${D}\\s*(?<range>${DASH})\\s*(?<rd>${D})(?:,?\\s+(?<ry>\\d{4}))?(?!\\w)`,
    `\\b(?<ad>${D})(?:\\s+of)?[\\s-]+(?<am>${M})(?:,?[\\s-]+(?<ay>\\d{4}))?(?!\\w)`,
    `\\b(?<bm>${M})\\s+(?<bd>${D})(?:,?\\s+(?<by>\\d{4}))?(?!\\w)`,
    "\\b(?<n1>\\d{1,2})(?<sep>[/.-])(?<n2>\\d{1,2})\\k<sep>(?<ny>\\d{4}|\\d{2})\\b",
    "\\b(?<s1>\\d{1,2})/(?<s2>\\d{1,2})(?![\\d/])",
  ].join("|"),
  "gi",
);

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WD = `(?:${WEEKDAYS.join("|")}|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)`;
const NUMBERS: Record<string, number> = { a: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const monthOf = (s: string) => MONTHS.indexOf(s.slice(0, 3).toLowerCase());

/** Between a cue and its date: "on", "the", "Monday,", "around". */
const GAP = `(?:\\s|,|:|\\(|on|the|by|from|around|about|to|in|at|office|work|the office|${WD})*`;
const BACK = new RegExp(`\\b(?:back|return(?:ing|s)?|resum(?:e|es|ing)|rejoin(?:ing)?|available(?: again)?(?: from)?|reachable(?: from)?)\\b${GAP}$`, "i");
const UNTIL = new RegExp(`(?:\\b(?:until|till|til|through|thru|to|upto|up to|including|ending)|-|–|—)\\s*(?:and including\\s*)?(?:(?:the|end of day|eod)\\s*)?(?:${WD},?\\s*)?(?:the\\s*)?$`, "i");
/** "I will not be back until 5 January": the 5th is the first day back, not the last day away. */
const NOT_UNTIL = /(?:\b(?:not|unable|cannot|no access|limited access)|n['’]t)\b[^.;!?\n]*\b(?:until|till|til)\b[^.;!?\n]*$/i;
const AWAY_ON = /\b(?:out|away|leave|off|vacation|holiday|travell?ing|closed)\b[^.;!?\n]{0,30}\bon\s*(?:\w+day,?\s*)?$/i;

/**
 * The first day back (yyyy-mm-dd) stated in an out of office message, or null. With several dates the latest one wins,
 * so an unclear message waits longer rather than writing too early.
 */
export function returnDate(message: string, receivedOn: string): string | null {
  const text = ownText(message).replace(/[ \t ]+/g, " ");
  const received = Date.parse(receivedOn);
  const year = Number(receivedOn.slice(0, 4));
  const ok = (t: number) => t > received && t <= received + MAX_AWAY_DAYS * DAY;
  const at = (y: number, m: number, d: number) => {
    const t = Date.UTC(y, m, d);
    return new Date(t).getUTCMonth() === m && new Date(t).getUTCDate() === d ? t : NaN;
  };
  /** Without a year: this year, or next year once the date has passed by more than a month. */
  const resolve = (y: string | undefined, m: number, d: number) => {
    if (y) return at(y.length === 2 ? 2000 + Number(y) : Number(y), m, d);
    const t = at(year, m, d);
    return t < received - 31 * DAY ? at(year + 1, m, d) : t;
  };

  const found: number[] = [];
  for (const m of text.matchAll(DATE)) {
    const g = m.groups!;
    let t = NaN;
    if (g.iy) t = at(Number(g.iy), Number(g.im) - 1, Number(g.id));
    else if (g.rm) t = resolve(g.ry, monthOf(g.rm), parseInt(g.rd!, 10));
    else if (g.am) t = resolve(g.ay, monthOf(g.am), parseInt(g.ad!, 10));
    else if (g.bm) t = resolve(g.by, monthOf(g.bm), parseInt(g.bd!, 10));
    else {
      // 05/01 is 5 January or May 1: take the later date that is close enough to be a leave.
      const [a, b] = [Number(g.n1 ?? g.s1), Number(g.n2 ?? g.s2)];
      const both = [resolve(g.ny, b - 1, a), resolve(g.ny, a - 1, b)].filter((x) => x > received && x < received + 120 * DAY);
      t = both.length ? Math.max(...both) : resolve(g.ny, b - 1, a);
    }
    if (Number.isNaN(t)) continue;
    const lineStart = Math.max(...[".", "!", "?", ";"].map((c) => text.lastIndexOf(`${c} `, m.index)), text.lastIndexOf("\n\n", m.index)) + 1;
    const before = text.slice(lineStart, m.index).replace(/\n/g, " ");
    const isEnd = !!g.range || UNTIL.test(before);
    if (BACK.test(before) || (isEnd && NOT_UNTIL.test(before))) found.push(t);
    else if (isEnd || AWAY_ON.test(before)) found.push(t + DAY);
  }
  const valid = found.filter(ok);
  if (valid.length) return iso(Math.max(...valid));
  // A stated date that has already passed says the message is out of date, not when they are back.
  if (found.length) return null;
  const t = relative(text.replace(/\n/g, " "), received);
  return t !== null && ok(t) ? iso(t) : null;
}

function relative(text: string, received: number): number | null {
  const today = new Date(received).getUTCDay();
  const nextMonday = received + (((8 - today) % 7) || 7) * DAY;
  const firstOf = (month: number, day = 1) => {
    const y = new Date(received).getUTCFullYear();
    const t = Date.UTC(y, month, day);
    return t > received ? t : Date.UTC(y + 1, month, day);
  };
  const cue = "\\b(back|return(?:ing)?|resum(?:e|ing)|until|till)\\b";
  let m: RegExpExecArray | null;

  if ((m = new RegExp(`\\b(?:until|till|through)(?: the)? end of(?: the)? (month|year|week|${M})`, "i").exec(text))) {
    const d = new Date(received);
    const what = m[1]!.toLowerCase();
    if (what === "week") return nextMonday;
    if (what === "year") return Date.UTC(d.getUTCFullYear() + 1, 0, 1);
    if (what === "month") return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1);
    const month = monthOf(what);
    const y = d.getUTCFullYear() + (month < d.getUTCMonth() ? 1 : 0);
    return Date.UTC(y, month + 1, 1);
  }
  if ((m = new RegExp(`${cue}(?: in)?(?: (early|mid|late))?[ -](${M})(?! ?\\d)`, "i").exec(text))) {
    return firstOf(monthOf(m[3]!), { mid: 15, late: 25 }[(m[2] ?? "").toLowerCase()] ?? 1);
  }
  if ((m = new RegExp(`${cue}[^.;!?]{0,20}?\\b(${WD})\\b`, "i").exec(text))) {
    const day = WEEKDAYS.findIndex((w) => w.startsWith(m![2]!.slice(0, 3).toLowerCase()));
    const next = received + (((day - today + 7) % 7) || 7) * DAY;
    return /^(until|till)$/i.test(m[1]!) && !NOT_UNTIL.test(text.slice(0, m.index + m[1]!.length)) ? next + DAY : next;
  }
  if ((m = new RegExp(`${cue}[^.;!?]{0,12}?\\btomorrow\\b`, "i").exec(text))) return received + (/^(until|till)$/i.test(m[1]!) ? 2 : 1) * DAY;
  if (new RegExp(`${cue}[^.;!?]{0,12}?\\bnext week\\b`, "i").test(text)) return nextMonday;
  if (/\b(?:out|away|leave|off|vacation|holiday|travell?ing)\b[^.;!?]{0,30}\bnext week\b/i.test(text)) return nextMonday + 7 * DAY;
  if (/\b(?:out|away|leave|off|vacation|holiday|travell?ing)\b[^.;!?]{0,30}\bthis week\b/i.test(text)) return nextMonday;
  if ((m = /\bfor (?:the )?(?:next |coming )?(\d{1,2}|a|one|two|three|four|five|six|seven|eight|nine|ten) (day|week|month)s?\b/i.exec(text))) {
    const n = NUMBERS[m[1]!.toLowerCase()] ?? Number(m[1]);
    return received + n * { day: 1, week: 7, month: 30 }[m[2]!.toLowerCase() as "day" | "week" | "month"] * DAY;
  }
  return null;
}

/** First day back, from the message or the default wait. */
export function awayUntil(message: string, receivedOn: string): { until: string; stated: boolean } {
  const stated = returnDate(message, receivedOn);
  return { until: stated ?? iso(Date.parse(receivedOn) + DEFAULT_AWAY_DAYS * DAY), stated: !!stated };
}

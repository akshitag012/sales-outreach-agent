/**
 * Catches text that describes an event in the past as if it were still to come, such as "has its inauguration on
 * 11 December" written on 17 December. The models are told today's date, but still miss this, so the app checks too.
 * It reads explicit dates only, and leaves alone wording that is already in the past tense.
 */
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DATE = new RegExp(
  `\\b(\\d{4})-(\\d{2})-(\\d{2})\\b|\\b(\\d{1,2})(?:st|nd|rd|th)?(?: of)? ${MONTH}(?:,? (\\d{4}))?(?!\\w)|\\b${MONTH} (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?(?!\\w)`,
  "gi",
);
const DAY = 86_400_000;

type Found = { raw: string; iso: string; before: string; after: string };

const sentences = (text: string) => text.split(/(?<=[.!?])\s+(?=[A-Z"'“])|\n+/).filter((s) => s.trim());

function datesIn(sentence: string, today: string): Found[] {
  const out: Found[] = [];
  for (const m of sentence.matchAll(DATE)) {
    const month = m[2] ? Number(m[2]) : MONTHS.indexOf((m[5] ?? m[7])!.slice(0, 3).toLowerCase()) + 1;
    const day = Number(m[3] ?? m[4] ?? m[8]);
    const year = Number(m[1] ?? m[6] ?? m[9] ?? 0);
    const at = (y: number) => Date.UTC(y, month - 1, day);
    const now = Date.parse(today);
    const thisYear = Number(today.slice(0, 4));
    // Without a year, people mean the nearest one.
    const time = year ? at(year) : [thisYear - 1, thisYear, thisYear + 1].map(at).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0]!;
    const d = new Date(time);
    if (month < 1 || month > 12 || d.getUTCDate() !== day) continue;
    out.push({ raw: m[0], iso: d.toISOString().slice(0, 10), before: sentence.slice(0, m.index), after: sentence.slice(m.index + m[0].length) });
  }
  return out;
}

const STARTS = "starts?|begins?|commences?|opens|launches|kicks? off";
/** Present or future wording that leads up to a date: "has its inauguration on", "both set for", "starting". */
const AHEAD = new RegExp(
  `(?<!\\b(?:was|were|been|originally) )\\b(?:${STARTS}|starting|beginning|commencing|(?:has|have) (?:its|their|an?)|(?:is|are) (?:on|due|planned|holding|hosting)|set for|scheduled for|slated for|due on|takes? place|holds|hosts|upcoming|coming up|will \\w+)\\b([^.;!?]*)$`,
  "i",
);
/** Words that show the date belongs to something reported as done. */
const DONE = /\b(?:after|since|following|raised|closed|announced|reported|launched|began|started|opened|was|were|held|said|had)\b/i;
const AHEAD_AFTER = new RegExp(`^[^.;!?]{0,40}\\b(?:is coming up|will \\w+|${STARTS})\\b`, "i");
const ABOUT_NOW = new RegExp(
  `\\b(?:starting|beginning|opening|launching|commencing|kicking off|${STARTS}) (?:right )?(?:now|today|tomorrow|soon|shortly|this week|next week)\\b|\\babout to (?:start|begin|open|launch)\\b`,
  "i",
);
const EVENT = /inaugurat|\bstart|\bbeg[iau]n|commenc|orientation|kick|\bevent\b|summit|conference|cohort|\bbatch\b/i;

/** "It said on 9 December it will open 45 stores": the date is when it was said, and the event is still to come. */
const SAID_ON = /\b(?:said|announced|reported|confirmed|revealed|told|wrote|posted|published)\b[^,.;!?]{0,40}$/i;

const treatsAsAhead = (d: Found) => {
  if (SAID_ON.test(d.before)) return false;
  const lead = AHEAD.exec(d.before);
  return (!!lead && lead[1]!.length <= 70 && !DONE.test(lead[1]!)) || (AHEAD_AFTER.test(d.after) && !/\band\b/i.test(d.after.slice(0, 40)) && !DONE.test(d.after.slice(0, 40)));
};

/** Event dates mentioned in the lead's own material, so "starting now" can be checked when the text has no date. */
function eventDates(texts: string[], today: string) {
  return texts.flatMap(sentences).flatMap((s) => datesIn(s, today).filter((d) => EVENT.test(d.before.slice(-80)) || EVENT.test(d.after.slice(0, 40))));
}

function staleDates(text: string, today: string): Found[] {
  return sentences(text).flatMap((s) => datesIn(s, today).filter((d) => d.iso < today && treatsAsAhead(d)));
}

/** The event that "starting now" refers to has passed: there is a past event date and none from today on. */
function passedEvent(texts: string[], today: string): Found | undefined {
  const events = eventDates(texts, today);
  if (events.some((d) => d.iso >= today)) return undefined;
  return events.sort((a, b) => b.iso.localeCompare(a.iso))[0];
}

const longDate = (iso: string) => new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** One problem per past date written as still to come. `sources` is the lead's reason and evidence quotes. */
export function timingProblems(text: string, today: string, sources: string[] = []): string[] {
  const dates = new Set(staleDates(text, today).map((d) => d.iso));
  if (ABOUT_NOW.test(text)) {
    const event = passedEvent([text, ...sources], today);
    if (event) dates.add(event.iso);
  }
  return [...dates].map((iso) => {
    const days = Math.round((Date.parse(today) - Date.parse(iso)) / DAY);
    return `It describes ${longDate(iso)} as still to come, but that was ${days} day${days === 1 ? "" : "s"} ago. Say it has happened, or leave it out.`;
  });
}

/**
 * Corrects a lead's reason: drops a separate sentence that says the event is starting now, and adds a plain note that
 * the date has passed. Safe to run again on its own result.
 */
export function correctReason(reason: string, today: string, sources: string[] = []): string {
  const past = new Set(staleDates(reason, today).map((d) => d.iso));
  let kept = sentences(reason);
  if (ABOUT_NOW.test(reason)) {
    const event = passedEvent([reason, ...sources], today);
    if (event) {
      past.add(event.iso);
      const rest = kept.filter((s) => !ABOUT_NOW.test(s));
      if (rest.length) kept = rest;
    }
  }
  const notes = [...past].map((iso) => `Note: ${longDate(iso)} has passed.`).filter((n) => !reason.includes(n));
  return notes.length || past.size ? [...kept, ...notes].join(" ") : reason;
}

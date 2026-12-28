/** The news on a closed lead: what happened, without the date and the company name, which stand next to it in the list. */

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
/** "On 22 December 2026, " and "In early December, ". Not "In 12 cities, ", and not "By March, ", which is a deadline. */
const DATED = new RegExp(`^(?:on|in|since|as of)\\s+(?:(?:early|mid|late)[\\s-]+)?(?:${DAY}\\s+)?${MONTH}(?:\\s+${DAY}(?!\\d))?(?:,?\\s+(?:19|20)\\d\\d)?(,)?\\s+`, "i");
/** The same at the end: "... on 18 December 2026". A month alone stays, as in "a summit in February". */
const DATED_AT_END = new RegExp(`,?\\s+(?:on|in)\\s+(?:${DAY}\\s+${MONTH}|${MONTH}\\s+${DAY}(?!\\d))(?:,?\\s+(?:19|20)\\d\\d)?$|,?\\s+(?:on|in)\\s+${MONTH},?\\s+(?:19|20)\\d\\d$`, "i");
/** A full stop after one of these does not end a sentence. Nor does one after an initial, as in "K. Krithivasan" or "U.S.", except in "Series B." */
const SHORT_FORM = /\b(?:dr|mr|mrs|ms|prof|st|rs|no|inc|ltd|pvt|co|corp|vs|approx|lt|gen|col|capt|sr|jr|smt|shri|sri|govt|dept|[ap]\.m)\.$/i;
const INITIAL = /(?<!\b(?:[Ss]eries|[Cc]lass|[Pp]hase|[Tt]ier|[Tt]ype|[Gg]rade|[Pp]lan|[Pp]art|[Gg]roup|[Vv]itamin|[Hh]epatitis) )(?<![\p{L}\p{N}])\p{Lu}\.$/u;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function firstSentence(text: string): string {
  let out = "";
  for (const part of text.split(/(?<=[.!?]["')\]]*)\s+(?=["'(]?[A-Z0-9])/)) {
    out = out ? `${out} ${part}` : part;
    if (!SHORT_FORM.test(out) && !INITIAL.test(out)) break;
  }
  return out;
}

/** Whether a date is the news's own, which the list shows below it. The date of an event still to come is not. */
function isNewsDate(text: string, on: string | null): boolean {
  if (!on) return false;
  const month = MONTHS.indexOf(new RegExp(`\\b(${MONTHS.join("|")})`, "i").exec(text)?.[1]?.toLowerCase() ?? "");
  const year = /\b(?:19|20)\d\d\b/.exec(text)?.[0];
  const day = /\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text)?.[1];
  if (month < 0) return false;
  const [y, m, d] = on.split("-").map(Number) as [number, number, number];
  const months = (year ? (y - Number(year)) * 12 : 0) + m - 1 - month;
  // The article may come out some days or weeks after what it reports.
  return months === 0 ? !day || Number(day) <= d + 1 : months === 1 || (!year && months === -11);
}

/** First words that say too little to be the company on their own: "India raised import duty" is not news about India Steel. */
const COMMON = /^(?:the|a|india|indian|new|united|national|general|first|global|international|american|british|royal|state|bank|air|great|good|big)$/i;
/** "has opened" can lose its first word. "has not paid", "had its licence suspended" and "has 40 stores" cannot. */
const NOT_A_VERB = /^(?:not|no|never|yet|its|their|his|her|a|an|the|to|more|over|about|around|nearly|almost|some|many|few)\b|^\d/i;

/** "Copperleaf Foods has opened ..." is "opened ..." next to that name. Only where a verb follows, so no other name is cut. */
function withoutSubject(text: string, company: string): string {
  const names = company.trim().split(/\s+/);
  for (let n = names.length; n > 0; n--) {
    if (n < names.length && names.slice(0, n).every((w) => COMMON.test(w))) return text;
    const m = new RegExp(`^(?:the\\s+)?${names.slice(0, n).map(escape).join("\\s+")}(?:\\s+\\([^)]*\\))?\\s+(?=\\p{Ll})`, "iu").exec(text);
    if (!m) continue;
    const rest = text.slice(m[0].length);
    if (!/^\p{Ll}/u.test(rest) || /^(?:and|or|of|in|at|for|from|with|to|by|group|co-?founder|founder|parent|supplier|investor)\b/i.test(rest)) return text;
    const has = /^(?:has|have|had)\s+(?:(?:just|now|recently|also|already)\s+)?(been\s+)?/.exec(rest);
    if (has) return NOT_A_VERB.test(rest.slice(has[0].length)) ? text : rest.slice(has[0].length);
    return rest.replace(/^(?:is|are|was|were)\s+(?=\w+(?:ing|ed)\b)/, "");
  }
  return text;
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Takes the company name and the date of the news, `on`, out of a sentence. */
export function trimNews(sentence: string, company: string, on: string | null): string {
  const whole = sentence.trim().replace(/[.;,\s]+$/, "");
  let s = whole;
  const start = DATED.exec(s);
  // Without a comma only a name may follow: "In May 2026 alone, ..." keeps its start.
  if (start && isNewsDate(start[0], on) && (start[1] || /^\p{Lu}/u.test(s.slice(start[0].length)))) s = s.slice(start[0].length);
  s = withoutSubject(s, company);
  const end = DATED_AT_END.exec(s);
  if (end && isNewsDate(end[0], on)) s = s.slice(0, end.index);
  // "Founded" says too little.
  return capital(s.split(/\s+/).length < 2 ? whole : s);
}

/** The first sentence of the news as a headline. Used until a shorter one has been written, and when none could be. */
export const shortNews = (fact: string, company: string, on: string | null): string => trimNews(firstSentence(fact.trim()), company, on);

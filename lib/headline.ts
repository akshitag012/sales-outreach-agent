/** The news on a closed lead: what happened, without the date and the company name, which stand next to it in the list. */

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const DAY = "\\d{1,2}(?:st|nd|rd|th)?";
/** "On 22 December 2026, " and "In early December, ". Not "In 12 cities, ". */
const DATED = new RegExp(`^(?:on|in|since|as of|by)\\s+(?:(?:early|mid|late)[\\s-]+)?(?:${DAY}\\s+)?${MONTH}(?:\\s+${DAY}(?!\\d))?(?:,?\\s+(?:19|20)\\d\\d)?(?:,\\s*|\\s+)`, "i");
/** The same at the end: "... on 18 December 2026". A month alone stays, as in "a summit in February". */
const DATED_AT_END = new RegExp(`,?\\s+(?:on|in)\\s+(?:${DAY}\\s+${MONTH}|${MONTH}\\s+${DAY}(?!\\d))(?:,?\\s+(?:19|20)\\d\\d)?$|,?\\s+(?:on|in)\\s+${MONTH},?\\s+(?:19|20)\\d\\d$`, "i");
/** A full stop after one of these does not end a sentence. */
const SHORT_FORM = /\b(?:dr|mr|mrs|ms|prof|st|rs|no|inc|ltd|pvt|co|vs|approx)\.$/i;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function firstSentence(text: string): string {
  let out = "";
  for (const part of text.split(/(?<=[.!?]["')\]]*)\s+(?=["'(]?[A-Z0-9])/)) {
    out = out ? `${out} ${part}` : part;
    if (!SHORT_FORM.test(out)) break;
  }
  return out;
}

/** "Copperleaf Foods has opened ..." is "opened ..." next to that name. Only where a verb follows, so no other name is cut. */
function withoutSubject(text: string, company: string): string {
  const names = company.trim().split(/\s+/);
  for (let n = names.length; n > 0; n--) {
    const m = new RegExp(`^(?:the\\s+)?${names.slice(0, n).map(escape).join("\\s+")}(?:\\s+\\([^)]*\\))?\\s+(?=\\p{Ll})`, "iu").exec(text);
    if (!m) continue;
    const rest = text.slice(m[0].length);
    if (!/^\p{Ll}/u.test(rest) || /^(?:and|or|of|in|at|for|from|with|to|by)\b/.test(rest)) return text;
    return rest.replace(/^(?:has|have|had)\s+(?:(?:just|now|recently|also)\s+)?|^(?:is|are|was|were)\s+(?=\w+(?:ing|ed)\b)/, "");
  }
  return text;
}

/** The first sentence of the news as a headline. Used until a shorter one has been written, and when none could be. */
export function shortNews(fact: string, company: string): string {
  const s = withoutSubject(firstSentence(fact.trim()).replace(DATED, ""), company).replace(/[.;,\s]+$/, "").replace(DATED_AT_END, "");
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : fact;
}

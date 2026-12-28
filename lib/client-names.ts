/** Finds a client's name in a text, so it never reaches a message the user has not allowed it in. */
import { companyKey } from "@/lib/services/connections";
import { normalizeDomain } from "@/lib/domains";

/** Words many companies share. On their own, at the start of a line, they give no one away. */
const SHARED = new Set(
  (
    "and of for the a an air auto bakery bank banking beauty bread brands burger burgers cafe cafes capital care chain chicken city clinic clinics coffee college company construction consulting consumer cosmetics credit dairy data design " +
    "diagnostic diagnostics digital education electric electronics energy engineering fashion finance financial first fitness food foods fresh fried furniture general global green group health healthcare home homes hospital hospitals " +
    "hotel hotels india indian industrial industries institute insurance international it kitchen kitchens labs learning life logistics marketing media medical motor motors national network new online packaged paints paper pharma " +
    "pizza power private property public quick realty resort resorts restaurant restaurants retail rice royal school schools security service services shoes snack snacks software solutions south north east west steel store stores " +
    "studio studios super supermarket supermarkets sweets systems tea tech technology technologies telecom textile textiles tours trading training transport travel travels university water wellness works world"
  ).split(" "),
);

const plain = (s: string) => s.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").trim();
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const ownWords = (company: string) => company.split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 2 && !SHARED.has(w.toLowerCase()) && companyKey(w));

/** The word as it is written in a name: Acme, ACME, or as the company spells it. */
const hasWord = (text: string, w: string) =>
  new RegExp(`(?<![\\p{L}\\p{N}])(?:${escape(w)}|${escape(w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())}|${escape(w.toUpperCase())})(?![\\p{L}\\p{N}])`, "u").test(text);

/** The whole name, however it is written: "ACME Burgers Pvt. Ltd." is named by "at Acme Burgers". */
export function namesCompany(text: string, company: string): boolean {
  const key = companyKey(company);
  if (!key || !` ${plain(text)} `.includes(` ${key} `)) return false;
  // A name of one everyday word ("Target") counts only where it is written as a name.
  return key.includes(" ") || new RegExp(`(?<![\\p{L}\\p{N}])(?:${escape(key.charAt(0).toUpperCase() + key.slice(1))}|${escape(key.toUpperCase())}|${escape(company.trim())})(?![\\p{L}\\p{N}])`, "u").test(text);
}

/** Any part that points to the company: its whole name, "Acme" for "Acme Burgers", or its web address. */
export function givesAway(text: string, company: string, domain?: string | null): boolean {
  if (namesCompany(text, company)) return true;
  const stem = normalizeDomain(domain)?.split(".")[0] ?? "";
  if (stem.length > 3 && !SHARED.has(stem) && plain(text).split(" ").includes(stem)) return true;
  return ownWords(company).some((w) => hasWord(text, w));
}

/**
 * The whole name, or a part of it that nothing in `known` explains: "at Acme" gives away Acme Burgers, unless the lead is
 * in Acme Road. A word that only starts a sentence is no sign: "Bright start" says nothing about Bright Foods.
 */
export function hintsAt(text: string, company: string, known: string): boolean {
  if (namesCompany(text, company)) return true;
  const inside = text.replace(/(^|[.!?:]["')\]]*\s+|\n\s*)[\p{L}\p{N}]+/gu, "$1");
  return ownWords(company).some((w) => hasWord(inside, w) && !hasWord(known, w));
}

/** The text with the name taken out. Null when part of the name is still there. */
export function withoutName(text: string, company: string, domain?: string | null): string | null {
  const words = company.trim().split(/\s+/).map(escape).join("\\s+");
  const suffix = "(?:\\s+(?:pvt|private|ltd|limited|inc|llp|llc|corp|corporation|plc)\\b\\.?)*";
  const key = companyKey(company)?.split(" ").map((w) => (w === "and" ? "(?:and|&)" : escape(w))).join("[^\\p{L}\\p{N}]+");
  const out = text
    .replace(new RegExp(`(?:\\bthe\\s+)?(?<![\\p{L}\\p{N}])(?:${words}|${key ?? words})(?![\\p{L}\\p{N}])${suffix}`, "giu"), "the client")
    .replace(/\s+/g, " ")
    .trim();
  return givesAway(out, company, domain) ? null : out.charAt(0).toUpperCase() + out.slice(1);
}

/** Checks what a model read in a document before it is stored: names and quotes must be printed in the text. */
import { z } from "zod";
import { FREEMAIL, normalizeDomain } from "@/lib/domains";
import { companyKey } from "@/lib/services/connections";
import { wasCut } from "@/lib/setup/text";
import { CLIENT_RELATIONS, type ClientRelation, type DocumentFindings } from "@/lib/types";
import { COMPANIES_PER_DOCUMENT } from "@/prompts/read-document";

const list = z.array(z.string().catch("")).nullish().catch(null);
export const FindingsReply = z.object({
  what: z.string().nullish(),
  companies: z
    .array(
      z.object({
        name: z.string().nullish(),
        about: z.string().nullish().catch(null),
        // "example" claims the least: that it is a kind of company to look for.
        relation: z.enum(CLIENT_RELATIONS).catch("example"),
        work: z.string().nullish().catch(null),
        quote: z.string().nullish().catch(null),
      }),
    )
    .nullish(),
  offer: z.string().nullish().catch(null),
  sellsTo: list,
  contacts: list,
  signals: list,
  avoid: list,
});

/** Lower case words, without accents and punctuation. "Smith & Co." and "smith and co" are the same. */
export const plainWords = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/['\u2018\u2019]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const squash = (s: string) => plainWords(s).replace(/ /g, "");

/** Same company, same key. companyKey knows only Latin letters, so other names are compared as written. */
export const keyOf = (name: string) => companyKey(name.normalize("NFKD").replace(/[\u0300-\u036f'\u2018\u2019]/g, "")) ?? plainWords(name);

/** No long dashes in anything the app writes for the user. */
export const tidy = (s: string | null | undefined) =>
  (s ?? "")
    .replace(/(\d)\s*[\u2013\u2014]\s*(?=[\d$\u20b9\u20ac\u00a3])/g, "$1 to ")
    .replace(/(\p{L})[\u2013\u2014](?=\p{L})/gu, "$1-")
    .replace(/\s*[\u2013\u2014]\s*/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
export const shorten = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 3).replace(/\s+\S*$/, "")}...`);

const COUNTED = ["one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve"];
const figures = (s: string) => (s.replace(/(\d),(?=\d{2,3}(?!\d))/g, "$1").match(/\d+(?:\.\d+)?/g) ?? []) as string[];
/** Every figure in it is printed in the source. */
export function figuresIn(source: string) {
  const printed = new Set(figures(source));
  // "Three hotels" may come back as "3 hotels".
  for (const w of source.toLowerCase().match(/[a-z]+/g) ?? []) if (COUNTED.includes(w)) printed.add(String(COUNTED.indexOf(w) + 1));
  return (s: string) => figures(s).every((n) => printed.has(n));
}

/** The user's own company, by name, website and work email. It is never its own client. */
export function ownCompany(o: { company: string | null; website: string | null; email?: string | null }) {
  const domains = [normalizeDomain(o.website), o.email ? o.email.slice(o.email.lastIndexOf("@") + 1).toLowerCase() : null].filter((d): d is string => !!d && !FREEMAIL.has(d) && !d.endsWith(".invalid"));
  const names = new Set([...(o.company ? [squash(keyOf(o.company))] : []), ...domains.map((d) => squash(d.split(".")[0]!))].filter(Boolean));
  return (name: string) => names.has(squash(keyOf(name)));
}

/** "Client A", "[Company name]" and "XYZ" are blanks in a template. */
const isBlank = (name: string) =>
  /[[\]<>{}_]|\.{3}/.test(name) || /^(?:the\s+)?(?:client|customer|company|prospect|organi[sz]ation|your company)(?:'?s?\s+name|\s+[a-z0-9])?$/i.test(name) || /^(?:abc|xyz|x{2,})(?:\s+(?:ltd|limited|corp|company|inc|pvt))*\.?$/i.test(name);

/** Phrase match on whole words, or, for a name split over lines or cells, on its letters. */
function namedIn(text: string) {
  const words = ` ${plainWords(text)} `;
  const letters = words.replace(/ /g, "");
  return (name: string) => {
    const key = plainWords(keyOf(name));
    if (!key) return false;
    return words.includes(` ${key} `) || (key.replace(/ /g, "").length >= 6 && letters.includes(key.replace(/ /g, "")));
  };
}

const STRENGTH: ClientRelation[] = ["current", "past", "talking", "example"];
export const stronger = (a: ClientRelation, b: ClientRelation) => STRENGTH.indexOf(a) - STRENGTH.indexOf(b);

/** `text` is null when only the model saw the document (a PDF on Anthropic): names and quotes then cannot be checked. */
export function checkFindings(raw: z.infer<typeof FindingsReply>, o: { text: string | null; own: (name: string) => boolean; fallback: string; atMost?: number }): DocumentFindings {
  const { text, atMost = COMPANIES_PER_DOCUMENT } = o;
  const named = text === null ? () => true : namedIn(text);
  const backed = text === null ? () => true : figuresIn(text);
  const words = text === null ? null : ` ${plainWords(text)} `;
  const printed = (quote: string) => {
    const q = plainWords(quote);
    return q.length > 0 && (words === null || words.includes(` ${q} `));
  };
  const line = (s: string | null | undefined, max: number) => {
    const t = tidy(s).replace(/\.$/, "");
    return t && !/^(?:null|none|unknown|n\/a)$/i.test(t) && backed(t) ? shorten(t, max) : null;
  };
  const lines = (all: string[] | null | undefined) => [...new Set((all ?? []).map((s) => line(s, 160)).filter((s): s is string => !!s))].slice(0, 8);

  const companies = new Map<string, DocumentFindings["companies"][number]>();
  for (const c of raw.companies ?? []) {
    const name = shorten((c.name ?? "").replace(/[\u2013\u2014]/g, "-").replace(/\s+/g, " ").trim(), 120);
    const key = keyOf(name);
    if (!name || !key || isBlank(name) || o.own(name) || !named(name)) continue;
    const quote = (c.quote ?? "").replace(/\s+/g, " ").replace(/^["'\u201c\u2018]+|["'\u201d\u2019]+$/g, "").replace(/\s*\.{3}$/, "").trim();
    const next = { name, about: line(c.about, 80), relation: c.relation, work: line(c.work, 200), quote: quote && printed(quote) ? shorten(quote, 240) : null };
    const known = companies.get(key);
    if (!known) companies.set(key, next);
    else {
      const [best, other] = stronger(next.relation, known.relation) < 0 ? [next, known] : [known, next];
      companies.set(key, { ...best, about: best.about ?? other.about, work: best.work ?? other.work, quote: best.quote ?? other.quote });
    }
  }
  const all = [...companies.values()];
  const offer = tidy(raw.offer);
  const what = line(raw.what, 80) ?? o.fallback;
  const notes = [text !== null && wasCut(text) ? "only its start and end were read" : null, all.length >= atMost ? `only ${atMost} companies were used` : null].filter(Boolean);
  return {
    what: notes.length ? `${what} (${notes.join(", ")})` : what,
    companies: all.slice(0, atMost),
    offer: offer && !/^(?:null|none|unknown)$/i.test(offer) && backed(offer) ? shorten(offer, 300) : null,
    sellsTo: lines(raw.sellsTo),
    contacts: lines(raw.contacts),
    signals: lines(raw.signals),
    avoid: lines(raw.avoid),
  };
}

export const isUseful = (f: DocumentFindings) => f.companies.length > 0 || !!f.offer || f.sellsTo.length > 0 || f.contacts.length > 0 || f.signals.length > 0;

/** For the server log. A database error quotes its parameters, which here are the document itself, so only its cause is kept. */
export function reasonForLog(e: unknown): string {
  const cause = (e as { cause?: unknown })?.cause;
  const msg = cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
  return msg.split("\nparams:")[0]!.slice(0, 500);
}

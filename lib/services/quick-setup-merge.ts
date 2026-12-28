/**
 * Puts the companies from documents, notes, the website and the email scan together, one entry per company. Plain code
 * and no model, so what the user wrote always wins the same way.
 */
import { z } from "zod";
import type { Client } from "@/lib/services/clients";
import { figuresIn, keyOf, plainWords, shorten, stronger, tidy } from "@/lib/services/document-findings";
import { EMAIL_EVIDENCE, NOT_KNOWN, type ClientEvidence, type ClientRelation, type DocumentFindings, type EvidenceRef, type IcpLine, type IcpSections } from "@/lib/types";

/** One thing that was read. `id` is the document's id, "notes" or "website". */
export type Source = { type: "notes" | "document" | "website"; id: string; label: string; found: DocumentFindings; /** The website's pages. */ pages?: { url: string; text: string }[] };

type Mention = {
  company: string;
  relation: ClientRelation;
  about: string | null;
  work: string | null;
  evidence: { type: ClientEvidence; ref: string; url: string | null; note: string | null };
  /** Who to believe: notes first, then documents, email, the website. */
  rank: number;
};
const RANK = { notes: 0, document: 1, email: 2, website: 3 } as const;

/** One company, with the row that is already on the list for it, if there is one. */
export type Entry = { id: string; keys: Set<string>; mentions: Mention[]; row: Client | null };

const isEmail = (c: Client) => (EMAIL_EVIDENCE as readonly string[]).includes(c.evidenceType);
/** Rows an earlier build wrote and nobody changed. Everything else on the list is the user's or the email scan's. */
export const fromBuild = (c: Client) => c.kept && !c.edited && ["document", "notes", "website", "suggested"].includes(c.evidenceType);
/** Rows this build may replace. One whose source could not be read this time stays. `unread` holds the ids of those sources. */
export const replaceable = (c: Client, unread: Set<string>) => fromBuild(c) && !unread.has(c.evidenceRef);

const letters = (s: string) => plainWords(s).replace(/ /g, "");
/** "Copperleafbank" from an email domain and "Copperleaf Bank" in a proposal. */
const domainKey = (domain: string | null) => (domain ? letters(domain.split(".")[0]!) : null);
export const keysOf = (company: string, domain: string | null) => new Set([keyOf(company), letters(keyOf(company)), domainKey(domain)].filter((k): k is string => !!k));
export const overlap = (a: Set<string>, b: Set<string>) => [...a].some((k) => b.has(k));

/** The most believable mention first. An example says nothing about a company that is a client elsewhere. */
const byTrust = (a: Mention, b: Mention) => Number(a.relation === "example") - Number(b.relation === "example") || a.rank - b.rank || stronger(a.relation, b.relation);

/** Every company found or already kept, without the ones the user removed. */
export function mergeCompanies(sources: Source[], rows: Client[], unread = new Set<string>()): Entry[] {
  const removed = rows.filter((r) => !r.kept).map((r) => keysOf(r.company, r.domain));
  const entries: Entry[] = rows.filter((r) => r.kept && !replaceable(r, unread)).map((row) => ({ id: "", keys: keysOf(row.company, row.domain), mentions: [], row }));
  // What the user wrote comes first in the list, too.
  for (const s of [...sources].sort((a, b) => RANK[a.type] - RANK[b.type])) {
    for (const c of s.found.companies) {
      const keys = keysOf(c.name, null);
      if (removed.some((r) => overlap(r, keys))) continue;
      const mention: Mention = {
        company: c.name,
        relation: c.relation,
        about: c.about,
        work: c.work,
        evidence: { type: s.type, ref: s.id, url: s.pages ? (s.pages.find((p) => letters(p.text).includes(letters(keyOf(c.name)))) ?? s.pages[0])?.url ?? null : null, note: c.quote },
        rank: RANK[s.type],
      };
      const known = entries.find((e) => overlap(e.keys, keys));
      if (known) known.mentions.push(mention);
      else entries.push({ id: "", keys, mentions: [mention], row: null });
    }
  }
  entries.forEach((e, i) => (e.id = `c${i + 1}`));
  return entries;
}

export type Facts = { company: string; domain: string | null; relation: ClientRelation; about: string | null; work: string | null; evidence: Mention["evidence"] };

/** What is known of one company, the most trusted source first. */
export function factsOf(e: Entry): Facts {
  const said = [...e.mentions].sort(byTrust);
  const first = said[0];
  const about = said.find((m) => m.about)?.about ?? null;
  const known = said.find((m) => m.work && m.relation === first!.relation) ?? said.find((m) => m.work);
  // In talks again with a company they worked with before.
  const earlier = known && first!.relation === "talking" && known.relation === "past";
  const work = known ? (earlier ? `Earlier: ${known.work}` : known.work) : null;
  const { row } = e;
  if (!row) {
    // The longest name is the full one: "Copperleaf" in the notes, "Copperleaf Bank" in the proposal.
    const company = said.map((m) => m.company).sort((a, b) => b.length - a.length)[0]!;
    return { company, domain: null, relation: first!.relation, about, work, evidence: first!.evidence };
  }
  const evidence = { type: row.evidenceType, ref: row.evidenceRef, url: row.evidenceUrl, note: row.evidenceNote };
  // The user's own words and documents know better than a guess from email headers, or than the original setup, which
  // never asked how a company stands to the user. A row the user changed stays as it is.
  const corrects = !row.edited && (isEmail(row) || row.evidenceType === "user") && first && first.relation !== "example" && first.rank < RANK.email;
  return { company: row.company, domain: row.domain, relation: corrects ? first.relation : row.relation, about: row.about ?? about, work: row.work ?? work, evidence };
}

/* ---------- The model's reply ---------- */

const text = z.string().nullish().catch(null);
const Line = z.object({ text: z.string().min(1), from: text });
export const ProfileReply = z.object({
  sections: z.object({
    whoWeSellTo: z.array(Line).min(1),
    whyNowSignals: z.array(Line).default([]),
    whoToContact: z.array(z.object({ title: z.string().min(1), subPersona: text, caresAbout: text, from: text })).min(1),
    exclusions: z.array(Line).default([]),
    fitScoreRule: z.array(Line).default([]),
  }),
  offer: text,
  clients: z.array(z.object({ id: z.string(), about: text, work: text, domain: text, sameAs: text })).nullish(),
  examples: z.array(z.object({ company: z.string().nullish(), domain: text, about: text, why: text })).nullish(),
});
export type ProfileReply = z.infer<typeof ProfileReply>;

const short = (s: string | null | undefined, max: number) => {
  const t = tidy(s).replace(/\.$/, "");
  return t && !/^(?:null|none|unknown|not sure|n\/a)$/i.test(t) ? shorten(t, max) : null;
};

/** One name is part of the other, or its initials: enough to believe a model that says two names are one company. */
function mayBeSame(a: string, b: string) {
  const [x, y] = [keyOf(a), keyOf(b)].map((k) => k.split(" ")) as [string[], string[]];
  const [few, many] = x.length <= y.length ? [x, y] : [y, x];
  return few.every((w) => many.includes(w)) || (few.length === 1 && few[0]!.length > 1 && few[0] === many.map((w) => w[0]).join("")) || letters(a) === letters(b);
}

/** Joins entries the model recognised as one company, when their names agree. A row already on the list is the one that stays. */
export function joinSame(entries: Entry[], reply: ProfileReply): Entry[] {
  const out = new Map(entries.map((e) => [e.id, e]));
  for (const c of reply.clients ?? []) {
    const [a, b] = [out.get(c.id), c.sameAs ? out.get(c.sameAs) : undefined];
    if (!a || !b || a === b || (a.row && b.row) || !mayBeSame(factsOf(a).company, factsOf(b).company)) continue;
    const [keep, drop] = a.row ? [a, b] : [b, a];
    out.set(keep.id, { ...keep, keys: new Set([...keep.keys, ...drop.keys]), mentions: [...keep.mentions, ...drop.mentions] });
    out.delete(drop.id);
  }
  return [...out.values()];
}

/** A website address is kept only when it looks like the company's name, because models make them up. */
export function plausibleDomain(company: string, raw: string | null | undefined): string | null {
  const m = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:\/.*)?$/i.exec((raw ?? "").trim());
  if (!m) return null;
  const domain = m[1]!.toLowerCase();
  const label = letters(domain.split(".")[0]!);
  const words = keyOf(company).split(" ");
  const initials = words.map((w) => w[0]).join("");
  return label.length > 1 && (label.includes(words.find((w) => w.length > 2) ?? words[0]!) || words.join("").includes(label) || label === initials) ? domain : null;
}

/** The model writing about its task: "No exclusions are given in the input". It says nothing about which companies to look for. */
const ABOUT_INPUT = /\b(?:the input|(?:not|isn't|aren't) (?:stated|listed|given|specified|mentioned|known|provided|clear)|(?:cannot|can't|unable to) (?:infer|identify|tell|say|determine)|(?:no|none of the) (?:specific|signals?|exclusions?|sizes?|places?|further|other) .*\b(?:listed|given|stated|specified|named|known|notes|sources?))\b/i;

/** Most of its words are in the source, by their first letters: "workshops" and "workshop" agree. */
function grounded(claim: string, source: string) {
  const stems = (s: string) => plainWords(s).split(" ").filter((w) => w.length > 3).map((w) => w.slice(0, 5));
  const from = new Set(stems(source));
  const said = stems(claim);
  return said.length > 0 && said.filter((w) => from.has(w)).length / said.length >= 0.6 && figuresIn(source)(claim);
}

/** Adds what the model knew to what was missing. Nothing that a source or the user said is replaced. */
export function fillIn(facts: Facts, entry: Entry, reply: ProfileReply, site: string | null): Facts {
  const c = reply.clients?.find((x) => x.id === entry.id);
  if (!c) return facts;
  const source = [facts.evidence.note, site, ...entry.mentions.map((m) => m.evidence.note)].filter(Boolean).join(" ");
  const about = short(c.about, 80);
  const work = short(c.work, 200);
  return {
    ...facts,
    domain: facts.domain ?? plausibleDomain(facts.company, c.domain),
    about: facts.about ?? (about && figuresIn(source)(about) ? about : null),
    work: facts.work ?? (work && facts.relation !== "example" && grounded(work, source) ? work : null),
  };
}

export type Suggestion = { company: string; domain: string | null; about: string | null; why: string | null };

/** Suggested companies, without any that is on the list, was removed, or is the user's own. */
export function suggestions(reply: ProfileReply, wanted: number, taken: Set<string>[], own: (name: string) => boolean): Suggestion[] {
  const out: Suggestion[] = [];
  const used = [...taken];
  for (const x of reply.examples ?? []) {
    const company = short(x.company, 120);
    if (out.length >= wanted || !company || own(company)) continue;
    const domain = plausibleDomain(company, x.domain);
    const keys = keysOf(company, domain);
    if (used.some((k) => overlap(k, keys))) continue;
    used.push(keys);
    out.push({ company, domain, about: short(x.about, 80), why: short(x.why, 160) });
  }
  return out;
}
export const takenKeys = (entries: Entry[], rows: Client[]) => [...entries.map((e) => e.keys), ...rows.filter((r) => !r.kept).map((r) => keysOf(r.company, r.domain))];

const OWN_LINES = 10;
/** The new sections with the lines the user wrote on the profile before them. */
export function withOwnLines(next: IcpSections, before: IcpSections | undefined): IcpSections {
  if (!before) return next;
  const join = <T extends IcpLine>(mine: T[], theirs: T[]): T[] => {
    const own = mine.filter((l) => l.evidence.type === "answer").slice(0, OWN_LINES);
    const said = new Set(own.map((l) => plainWords(l.text)));
    return [...own, ...theirs.filter((l) => !said.has(plainWords(l.text)))].slice(0, 20);
  };
  return {
    ...next,
    whoWeSellTo: join(before.whoWeSellTo, next.whoWeSellTo),
    whyNowSignals: join(before.whyNowSignals, next.whyNowSignals),
    whoToContact: join(before.whoToContact, next.whoToContact),
    exclusions: join(before.exclusions, next.exclusions),
  };
}

/**
 * The profile, with each line's evidence resolved from the name the model gave. A line that cites nothing that exists,
 * or gives a figure nobody wrote, is a guess and says so.
 */
export function profileSections(reply: ProfileReply, clients: { id: string; company: string; relation: ClientRelation; domain: string | null; suggested: boolean }[], sources: Source[], written: string): IcpSections {
  const backed = figuresIn(written);
  const evidence = (from: string | null | undefined, said: string): EvidenceRef => {
    const name = (from ?? "").trim();
    if (!name || !backed(said)) return { type: "guess" };
    const source = sources.find((s) => plainWords(s.label) === plainWords(name) || s.id === name);
    if (source) return { type: "source", ref: source.id, label: source.label };
    const client = clients.find((c) => !c.suggested && keyOf(c.company) === keyOf(name));
    return client ? { type: "client", ref: client.id, label: client.company } : { type: "guess" };
  };
  const lines = (all: { text: string; from?: string | null }[]) => {
    const seen = new Set<string>();
    return all
      .map((l) => ({ text: short(l.text, 200), from: l.from }))
      .filter((l): l is { text: string; from: string | null | undefined } => !!l.text && !ABOUT_INPUT.test(l.text) && !seen.has(plainWords(l.text)) && !!seen.add(plainWords(l.text)))
      .slice(0, 5)
      .map((l) => ({ text: l.text, evidence: evidence(l.from, l.text) }));
  };
  const s = reply.sections;
  const sellTo = lines(s.whoWeSellTo);
  return {
    whoWeSellTo: sellTo.length ? sellTo : lines(sources.flatMap((x) => x.found.sellsTo.map((t) => ({ text: t, from: x.label })))),
    whyNowSignals: lines(s.whyNowSignals),
    whoToContact: s.whoToContact
      .map((c) => ({ ...c, title: short(c.title, 80) }))
      .filter((c, i, all) => c.title && all.findIndex((o) => plainWords(o.title ?? "") === plainWords(c.title!)) === i)
      .slice(0, 5)
      .map((c) => ({ text: c.title!, title: c.title!, subPersona: short(c.subPersona, 60) ?? c.title!, caresAbout: short(c.caresAbout, 160) ?? NOT_KNOWN, evidence: evidence(c.from, "") })),
    exclusions: lines(s.exclusions),
    // The score itself is a figure nobody wrote, so only what follows it is checked.
    fitScoreRule: s.fitScoreRule.slice(0, 5).flatMap((l) => {
      const t = short(l.text, 200);
      return t ? [{ text: t, evidence: evidence(l.from, t.replace(/^\s*[1-5]\s*[:.]/, "")) }] : [];
    }),
    moreLikeThis: clients
      .filter((c) => c.relation !== "talking")
      .slice(0, 50)
      .map((c) => ({ text: c.company, ...(c.domain ? { domain: c.domain } : {}), evidence: c.relation === "example" ? { type: "guess" as const } : { type: "client" as const, ref: c.id, label: c.company } })),
  };
}

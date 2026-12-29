/**
 * Compares leads with the user's client list and says why each one suits them: "You work with Acme Burgers now. ...".
 * The model picks the client and says what the two have in common. How the client stands to the user is written here,
 * from the list, and the client, the figures and the wording of the rest are checked before anything is stored.
 */
import { and, desc, eq, inArray, isNotNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { getCurrentIcp } from "@/db/queries/scoped";
import { leads, quickSetups } from "@/db/schema";
import { namesCompany } from "@/lib/client-names";
import { gate } from "@/lib/gate";
import type { PageReader } from "@/lib/links";
import { LlmStepError, runStep } from "@/lib/llm";
import { clientList, matchKey, type Client } from "@/lib/services/clients";
import { CLAIM_MINUTES, claimCompanies, companyMoneySpent, describeCompanies, figures, tidy, words } from "@/lib/services/company-profile";
import { companyKey } from "@/lib/services/connections";
import { confirmedNotes, getVoiceProfile } from "@/lib/services/voice";
import { wordCount } from "@/lib/text";
import { reasonOf, splitClaims } from "@/lib/claims";
import { firstSentence, trimNews } from "@/lib/headline";
import type { ClientMatch, ClientRelation } from "@/lib/types";
import { clientMatchPrompt, type ClientMatchVars } from "@/prompts/client-match";
import { reasonForLog } from "@/lib/log";

const CALL_CAP_USD = 0.05;
export const MATCHES_AT_ONCE = 20;
/** The fast model thinks longer the more it compares: on 28 Dec 2026 it ran out of room on 8 leads, and answered 4 in 8 seconds. */
const LEADS_PER_CALL = 4;
export const WHY_MAX_WORDS = 45;
/** How long a draft waits for another job that is describing and comparing its lead. */
const WAIT_MS = 40_000;
const POLL_MS = 1000;
/** A lead described this recently is about to be compared by the job that described it. */
const JUST_DESCRIBED_MS = 10_000;

const text = z.string().nullish().catch(null);
const Reply = z.object({
  matches: z.array(
    z.object({
      id: z.coerce.string(),
      client: text,
      also: z.array(z.string()).nullish().catch(null),
      strength: z.enum(["close", "partial", "none"]).catch("none"),
      profileLine: z.coerce.number().int().nullish().catch(null),
      because: text,
      headline: text,
    }),
  ),
});
export type MatchReply = z.infer<typeof Reply>["matches"][number];

type Known = Pick<Client, "company" | "relation" | "about" | "work" | "evidenceType">;
type LeadVars = ClientMatchVars["leads"][number];
type Made = Omit<ClientMatch, "key">;

/* ---------- The sentence ---------- */

const listed = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** How these clients stand to the user, in one sentence: "You work with Acme Burgers now and are in talks with Zesty Foods." */
export function standing(list: Pick<Known, "company" | "relation" | "evidenceType">[]): string {
  const say = (r: ClientRelation, cs: typeof list) => {
    const names = listed(cs.map((c) => c.company));
    if (r === "current") return `work with ${names} now`;
    if (r === "talking") return `are in talks with ${names}`;
    if (r === "past") return `worked with ${names} before`;
    // The build suggested some examples itself. The user kept them, but did not name them.
    if (cs.some((c) => c.evidenceType === "suggested")) return `have ${names} on your list as ${cs.length > 1 ? "examples" : "an example"}`;
    return `named ${names} as ${cs.length > 1 ? "examples" : "an example"}`;
  };
  const relations = [...new Set(list.map((c) => c.relation))];
  return `You ${listed(relations.map((r) => say(r, list.filter((c) => c.relation === r))))}.`;
}

/** "Quick service restaurants" in the middle of a sentence. Leaves names and initials as they are. */
const midSentence = (s: string) => (/^(?:[A-Z][A-Z]|(?:Indian?|Asian?|European?|American?|British|African?|German|French|Japanese|Chinese)\b)/.test(s) ? s : s.charAt(0).toLowerCase() + s.slice(1));
const clean = (s: string | null | undefined) => tidy((s ?? "").replace(/(\d)\s*[\u2012-\u2015]\s*(?=\d)/g, "$1 to ").replace(/\s-+\s/g, ", ")).replace(/!/g, ".");
const firstWords = (s: string, n: number) => (wordCount(s) <= n ? s : `${s.split(/\s+/).slice(0, n).join(" ")} ...`);
const ended = (s: string) => (/[.?]$/.test(s) ? s : `${s}.`);

const PRAISE =
  /\b(?:similar|same|matching) (?:company )?(?:profile|dna|ethos)\b|\b(?:perfect|ideal|great|excellent|strong|natural|good|clear) (?:fit|match|candidate|prospect|opportunity|target)\b|\baligns?\b|\b(?:exciting|impressive|innovative|leading|renowned|prestigious|world class|trusted)\b/i;
/** Work the user has not done, for a client they are only talking to, or an example. */
const DONE_WORK =
  /\byou(?:'ve| have)? (?:already |now |just )?(?:ran|run|did|do|done|trained|train|built|build|delivered|deliver|taught|teach|worked|work|helped|help|made|gave|sold|provided|provide|supplied|supply|led)\b|\byour (?:past |earlier |previous |existing |current )?(?:work|projects?|sessions?|training|programmes?|programs?) (?:with|for|at|there)\b/i;
const RESTATES = /^you (?:now |currently )?(?:work|are (?:now |currently )?in talks|worked|have worked|named)\b/i;

const MANY: [RegExp, number][] = [
  [/\bdozens\b/, 24],
  [/\bhundreds\b/, 200],
  [/\bthousands\b/, 2000],
  [/\blakhs?\b/, 100_000],
  [/\bmillions?\b/, 1_000_000],
  [/\bcrores?\b/, 10_000_000],
];
const SPELLED = "three four five six seven eight nine ten eleven twelve".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const spelled = (s: string) => [
  ...SPELLED.filter((w) => s.includes(` ${w} `)).map((w) => String(SPELLED.indexOf(w) + 3)),
  ...TENS.filter((w) => s.includes(` ${w} `)).map((w) => String((TENS.indexOf(w) + 2) * 10)),
];

/** Every figure, in digits or words, is in the source, and "hundreds" has a figure of that size behind it. */
export function figuresBacked(sentence: string, source: string): boolean {
  const [said, given] = [words(sentence), words(source)].map((s) => s.replace(/\./g, (d, i: number, all: string) => (/\d/.test(all[i - 1] ?? "") && /\d/.test(all[i + 1] ?? "") ? d : " ")).replace(/\s+/g, " ")) as [string, string];
  const printed = new Set([...figures(given), ...spelled(given)]);
  if (![...figures(said), ...spelled(said)].every((n) => printed.has(n))) return false;
  const sizes = figures(given).map(Number).filter((n) => !(n >= 1900 && n <= 2100));
  return MANY.every(([word, least]) => !word.test(said) || word.test(given) || sizes.some((n) => n >= least));
}

const oneSentence = (s: string) =>
  clean(s)
    .split(/(?<=[.?])\s+(?=[A-Z0-9])/)
    .filter((x) => x && !RESTATES.test(x))[0] ?? "";

/** What the model said the two have in common, or null when it may not be shown. */
function usable(raw: string | null | undefined, about: Known[], lead: LeadVars, everyone: Known[], v: Pick<ClientMatchVars, "profile" | "offer">): string | null {
  const s = oneSentence(raw ?? "");
  if (wordCount(s) < 5 || PRAISE.test(s)) return null;
  // "Both" is about two companies, "all of them" about more. The sentence before it names a different number.
  if (about.length > 1 ? /\bboth\b/i.test(s) : /\ball (?:of them|three|four)\b|\bthey all\b/i.test(s)) return null;
  const source = JSON.stringify([lead, about.map((c) => [c.company, c.about, c.work]), v.profile.map((p) => p.text), v.offer]);
  if (!figuresBacked(s, source)) return null;
  // Another client named here would come without how it stands to the user.
  if (everyone.some((c) => !about.includes(c) && namesCompany(s, c.company))) return null;
  if (about.length && !about.some((c) => c.relation === "current" || c.relation === "past") && DONE_WORK.test(s)) return null;
  return ended(s);
}

const NONE_CLOSE = "None of your clients is close to this one.";

/** Words that say what a company is, without the ones most descriptions have. */
const kindWords = (s: string) =>
  new Set(
    words(s)
      .replace(/\./g, " ")
      .split(/\s+/)
      .filter((w) => w.length > 3 && !/^(?:with|that|from|their|them|which|company|companies|business|businesses|services?|leading|india|indian|based|group|across|than|more|over|have|staff|employees|size|mid|large|small|private|limited)$/.test(w))
      .map((w) => w.replace(/(?:ies|y)$/, "i").replace(/s$/, "")),
  );
const shared = (a: Set<string>, b: Set<string>) => [...a].filter((w) => b.has(w)).length;
function nearest<T>(items: T[], of: (item: T) => string, to: string, least: number): T | null {
  const target = kindWords(to);
  const [best] = items.map((item) => ({ item, n: shared(kindWords(of(item)), target) })).sort((a, b) => b.n - a.n);
  return best && best.n >= least ? best.item : null;
}

const describes = (lead: LeadVars) => [lead.does, lead.industry].filter(Boolean).join(", ");

/** The sentence made here, from the client's own description and the lead's, when the model's cannot be used. */
function plainMatch(client: Known, lead: LeadVars, strength: "close" | "partial"): Made {
  const about = client.about ? ` (${midSentence(clean(client.about).replace(/\.$/, ""))})` : "";
  const does = clean(lead.does).split(/(?<=\.)\s/)[0]!.replace(/\.$/, "");
  const opening = `${standing([client]).slice(0, -1)}${about}.`;
  const rest = does ? `${lead.company} is in a similar line: ${midSentence(firstWords(does, WHY_MAX_WORDS - 8 - wordCount(opening) - wordCount(lead.company)))}` : `${lead.company} is in a similar line`;
  return { why: `${opening} ${ended(rest)}`, client: client.company, relation: client.relation, strength };
}

function noMatch(because: string | null, line: string | null, any: boolean): Made {
  const wanted = line ? `It fits because you want ${midSentence(firstWords(clean(line).replace(/\.$/, ""), 28))}.` : null;
  const why = because ?? wanted ?? (any ? "Its kind of business is not in your profile either." : "No line of your profile describes this one.");
  return { why: any ? `${NONE_CLOSE} ${why}` : why, client: null, relation: null, strength: "none" };
}

/** Turns the model's answer for one lead into what the user reads. Without a usable answer, the sentence is made here. */
export function checkMatch(raw: MatchReply, lead: LeadVars, list: Known[], v: Pick<ClientMatchVars, "profile" | "offer">): Made {
  const find = (name: string | null | undefined) => {
    const key = companyKey(name);
    return key ? list.find((c) => companyKey(c.company) === key) : undefined;
  };
  const picked = raw.strength === "none" ? undefined : find(raw.client);
  if (raw.strength !== "none" && picked) {
    const others = raw.strength === "close" ? [...new Set((raw.also ?? []).map(find))].filter((c): c is Known => !!c && c !== picked).slice(0, 2) : [];
    for (let n = others.length; n >= 0; n--) {
      const about = [picked, ...others.slice(0, n)];
      const because = usable(raw.because, about, lead, list, v);
      const why = because && `${standing(about)} ${because}`;
      if (why && wordCount(why) <= WHY_MAX_WORDS) return { why, client: picked.company, relation: picked.relation, strength: raw.strength };
    }
    return plainMatch(picked, lead, raw.strength);
  }
  let line = v.profile.find((p) => p.line === raw.profileLine) ?? null;
  if (raw.strength !== "none") {
    // It named a company that is not on the list: go by the words of the descriptions.
    const near = nearest(list, (c) => c.about ?? "", describes(lead), 2);
    if (near) return plainMatch(near, lead, "partial");
    line ??= nearest(v.profile, (p) => p.text, describes(lead), 2);
  }
  const because = line && /^it fits because you want\b/i.test(raw.because?.trim() ?? "") ? usable(raw.because, [], lead, list, v) : null;
  const fits = because && wordCount(because) + (list.length ? wordCount(NONE_CLOSE) : 0) <= WHY_MAX_WORDS ? because : null;
  return noMatch(fits, line?.text ?? null, list.length > 0);
}

/* ---------- The headline ---------- */

/** Two short lines in the list. */
const HEADLINE_MAX = 65;
/** Words for something that has not happened, or did not. */
const NOT_YET = /\b(?:plans?|planned|planning|will|shall|talks|aims?|aiming|expects?|expected|proposes?|proposed|denied|denies|not|never|no longer|might|could|would|intends?|considering|exploring|seeks?|seeking|set to|due to|about to|yet to)\b|\b(?:is|are) \w+ing\b/i;
/** The same in a headline, which may also start with "Opening 12 clinics" or "To open 12 clinics". */
const SAYS_NOT_YET = new RegExp(`${NOT_YET.source}|^(?:\\w+ing|to)\\b`, "i");

/** The model's few words about the news. Null when they say more than the news does; the news itself is then shortened. */
export function checkHeadline(raw: string | null | undefined, company: string, fact: string | null, on: string | null): string | null {
  if (!raw || !fact) return null;
  const s = trimNews(clean(raw), company, on);
  if (firstSentence(s) !== s) return null;
  if (wordCount(s) < 2 || s.length > HEADLINE_MAX || namesCompany(s, company)) return null;
  if (PRAISE.test(s) || splitClaims(s).guess || !figuresBacked(s, fact)) return null;
  // "Plans to open 40 stores" must not become "Opened 40 stores".
  if (NOT_YET.test(fact) && !SAYS_NOT_YET.test(s)) return null;
  // A name in it is a name in the news. The first word is a verb with a capital.
  const inFact = new Set(fact.toLowerCase().split(/[^\p{L}\p{N}]+/u));
  const names = s.split(/[^\p{L}\p{N}]+/u).slice(1).filter((w) => /^\p{Lu}/u.test(w));
  return names.every((w) => inFact.has(w.toLowerCase())) ? s : null;
}

/* ---------- Reading and storing ---------- */

const lookedUp = or(isNotNull(leads.companyProfile), isNotNull(leads.companyCheckedAt));

/** Before the first message is out, the list shows the headline. Matches made until 28 Dec 2026 have none. */
const WANTS_HEADLINE = ["not_contacted", "drafted", "approved"] as const;
export const lacksHeadline = (l: Pick<typeof leads.$inferSelect, "clientMatch" | "outreachStatus">) =>
  !!l.clientMatch && l.clientMatch.headline === undefined && (WANTS_HEADLINE as readonly string[]).includes(l.outreachStatus);

/** Up to `limit` open leads whose match is missing, has no headline yet, or was made from an older client list or profile. */
export async function leadsToMatch(db: Db, userId: string, limit = MATCHES_AT_ONCE, only?: string[]): Promise<string[]> {
  if (only?.length === 0 || (await companyMoneySpent(db, userId))) return [];
  const [key, list, icp] = await Promise.all([matchKey(db, userId), clientList(db, userId), getCurrentIcp(db, userId)]);
  if (!list.length && !icp?.sections.whoWeSellTo.length) return [];
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(
      and(
        eq(leads.userId, userId),
        ne(leads.outreachStatus, "rejected"),
        lookedUp,
        or(sql`${leads.clientMatch}->>'key' is distinct from ${key}`, and(sql`not jsonb_exists(${leads.clientMatch}, 'headline')`, inArray(leads.outreachStatus, [...WANTS_HEADLINE]))),
        only ? inArray(leads.id, only) : undefined,
      ),
    )
    .orderBy(desc(leads.createdAt), desc(leads.id))
    .limit(limit);
  return rows.map((r) => r.id);
}

/** What the user sells, as they confirmed it. */
async function offerOf(db: Db, userId: string): Promise<string | null> {
  const [setup, voice] = await Promise.all([db.query.quickSetups.findFirst({ where: eq(quickSetups.userId, userId), columns: { offer: true } }), getVoiceProfile(db, userId)]);
  return setup?.offer ?? (voice?.notes ? (confirmedNotes(voice.notes).offer ?? null) : null);
}

/**
 * Compares these leads with the client list and stores why each one suits the user. Returns how many it stored. A lead
 * the model gives no answer for is asked about once more on its own, then left for the next job.
 */
export async function matchLeads(db: Db, userId: string, leadIds: string[]): Promise<number> {
  if (!leadIds.length) return 0;
  const [key, list, icp, offer, rows] = await Promise.all([
    matchKey(db, userId),
    clientList(db, userId),
    getCurrentIcp(db, userId),
    offerOf(db, userId),
    db.query.leads.findMany({
      where: and(eq(leads.userId, userId), inArray(leads.id, leadIds), ne(leads.outreachStatus, "rejected")),
      columns: { id: true, company: true, companyProfile: true, reason: true, reasonGuess: true, reasonDate: true, clientMatch: true },
    }),
  ]);
  const base = {
    offer,
    profile: (icp?.sections.whoWeSellTo ?? []).map((l, i) => ({ line: i + 1, text: l.text })),
    clients: list.map((c) => ({ company: c.company, relation: c.relation, about: c.about, work: c.work })),
  };
  type Item = { row: (typeof rows)[number]; vars: LeadVars };
  /** Returns the ones without an answer. */
  const compare = async (batch: Item[]): Promise<Item[]> => {
    let replies: MatchReply[];
    try {
      const { data } = await runStep(db, {
        userId,
        prompt: clientMatchPrompt,
        vars: { ...base, leads: batch.map((b) => b.vars) },
        schema: Reply,
        tier: "haiku",
        maxTokens: 8000,
        budgetUsd: CALL_CAP_USD,
      });
      replies = data.matches;
    } catch (e) {
      if (!(e instanceof LlmStepError)) throw e;
      console.error("Comparing leads with the client list failed", e.message);
      return batch;
    }
    const missed: Item[] = [];
    for (const item of batch) {
      const reply = replies.find((r) => r.id === item.vars.id);
      if (!reply) {
        missed.push(item);
        continue;
      }
      // A lead that only lacked its headline keeps the client it was compared with: the user may have acted on it.
      const kept = item.row.clientMatch?.key === key ? item.row.clientMatch : null;
      const match = kept ?? checkMatch(reply, item.vars, list, base);
      await db.update(leads).set({ clientMatch: { ...match, headline: checkHeadline(reply.headline, item.row.company, reasonOf(item.row).fact, item.row.reasonDate), key } }).where(and(eq(leads.userId, userId), eq(leads.id, item.row.id)));
    }
    return missed;
  };
  const through = gate(MATCHES_AT_ONCE / LEADS_PER_CALL);
  const pass = async (items: Item[], size: number) => {
    const batches = Array.from({ length: Math.ceil(items.length / size) }, (_, i) => items.slice(i * size, (i + 1) * size));
    return (await Promise.all(batches.map((b) => through(() => compare(b))))).flat();
  };
  const items = rows.map((row, i) => ({ row, vars: leadVars(row, String(i + 1)) }));
  const again = await pass(items, LEADS_PER_CALL);
  return items.length - (await pass(again, 1)).length;
}

/** Compares the next leads that need it. Returns how many it stored: 0 means there is nothing more to do now. */
export const matchWaiting = async (db: Db, userId: string) => matchLeads(db, userId, await leadsToMatch(db, userId));

const leadVars = (l: Pick<typeof leads.$inferSelect, "company" | "companyProfile" | "reason">, id: string): LeadVars => ({
  id,
  company: l.company,
  does: l.companyProfile ? [l.companyProfile.short, l.companyProfile.summary].map(ended).join(" ") : null,
  industry: l.companyProfile?.industry ?? null,
  size: l.companyProfile?.size ?? null,
  place: l.companyProfile?.place ?? null,
  news: l.reason,
});

/** Whether another job is describing or comparing one of these leads right now. */
async function busyElsewhere(db: Db, userId: string, leadIds: string[]): Promise<boolean> {
  const now = Date.now();
  const rows = await db.query.leads.findMany({
    where: and(eq(leads.userId, userId), inArray(leads.id, leadIds)),
    columns: { companyProfile: true, clientMatch: true, companyRequestedAt: true, companyCheckedAt: true },
  });
  return rows.some((l) => {
    if (l.companyRequestedAt && !l.companyProfile) return l.companyRequestedAt.getTime() > now - CLAIM_MINUTES * 60_000;
    return !l.clientMatch && !!l.companyCheckedAt && l.companyCheckedAt.getTime() > now - JUST_DESCRIBED_MS;
  });
}

/**
 * Describes and compares up to 20 new leads, so their drafts can use both. A lead another job is on is waited for, and
 * nothing here fails a draft: without an answer the draft is written without it.
 */
export async function compareLeads(db: Db, userId: string, leadIds: string[], deps: { readPage: PageReader; waitMs?: number }) {
  try {
    const mine = await claimCompanies(db, userId, new Date(), leadIds);
    await describeCompanies(db, userId, mine, deps);
    await matchLeads(db, userId, await leadsToMatch(db, userId, MATCHES_AT_ONCE, mine));
    const until = Date.now() + (deps.waitMs ?? WAIT_MS);
    while (Date.now() < until && (await busyElsewhere(db, userId, leadIds))) await new Promise((r) => setTimeout(r, POLL_MS));
    await matchLeads(db, userId, await leadsToMatch(db, userId, MATCHES_AT_ONCE, leadIds));
  } catch (e) {
    console.error("Comparing new leads failed", reasonForLog(e));
  }
}


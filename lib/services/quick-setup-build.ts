/** Reads what the user added and builds the client list and profile. Runs as background jobs (jobs/handlers.ts). */
import { and, eq, gt, inArray, isNotNull, isNull, lt, or } from "drizzle-orm";
import type { Db } from "@/db";
import { clients, icpVersions, quickSetups, setupDocuments, users } from "@/db/schema";
import { getCurrentIcp } from "@/db/queries/scoped";
import { track } from "@/lib/analytics";
import type { GoogleApi } from "@/lib/google";
import { connectionState, GoogleNotConnectedError } from "@/lib/google/tokens";
import type { PageReader } from "@/lib/links";
import { LlmBudgetError, LlmStepError, runStep } from "@/lib/llm";
import { LongScanError } from "@/lib/llm/openrouter";
import { countPages, MAX_PDF_PAGES } from "@/lib/llm/pdf";
import { reasonForLog } from "@/lib/log";
import { MAX_CLIENTS, type Client } from "@/lib/services/clients";
import { discoverClients } from "@/lib/services/discovery";
import { checkFindings, FindingsReply, isUseful, ownCompany, shorten, tidy } from "@/lib/services/document-findings";
import { getDraft } from "@/lib/services/icp";
import { setupRow, type SetupDocument, type SetupRow } from "@/lib/services/quick-setup";
import { factsOf, fillIn, joinSame, keysOf, mergeCompanies, overlap, ProfileReply, profileSections, replaceable, suggestions, takenKeys, withOwnLines, type Entry, type Facts, type Source, type Suggestion } from "@/lib/services/quick-setup-merge";
import { confirmedNotes, getVoiceProfile } from "@/lib/services/voice";
import { CLIENT_RELATIONS, type BuildStep, type DocumentFindings } from "@/lib/types";
import { buildProfilePrompt, type BuildProfileVars } from "@/prompts/build-profile";
import { COMPANIES_FROM_WEBSITE, COMPANIES_PER_DOCUMENT, readDocumentPrompt, type ReadDocumentVars } from "@/prompts/read-document";

export type BuildDeps = { google: GoogleApi; readPage: PageReader; now?: () => Date };

/** The most one document, and the step that puts everything together, may cost. */
const DOCUMENT_USD = 0.1;
const PROFILE_USD = 0.3;
const READ_SECONDS = 60;
const PROFILE_SECONDS = 90;
const EMAIL_SECONDS = 150;
/** How long the build waits for a document another job is reading. */
const WAIT_SECONDS = 60;
/** A document claimed this long ago belongs to a job that died. */
const CLAIM_MINUTES = 2;
/** Below this many real companies, well known ones are suggested, up to 5 on the whole list. */
const ENOUGH_COMPANIES = 3;
const LIST_WITH_EXAMPLES = 5;
/** Websites of clients opened to say what the company is. */
const SITES = 12;
const PAGE_CHARS = 7000;
/** Shorter than this, a site shows a loading screen or a cookie notice. */
const ENOUGH_TEXT = 200;
const NOTES_CHARS = 8000;

/** Something the user can act on. `final`: reading the same file again cannot help. */
class SetupProblem extends Error {
  constructor(
    message: string,
    public final = false,
  ) {
    super(message);
  }
}

const NO_ANSWER = "The AI did not answer. Try again in a minute.";

/** Turns any error into words for the user. The detail goes to the server log. */
function problem(e: unknown, file?: string): SetupProblem {
  if (e instanceof SetupProblem) return e;
  if (e instanceof GoogleNotConnectedError) return new SetupProblem("Gmail is not connected. Connect it and build the list again.");
  const cause = (e as { cause?: unknown })?.cause;
  if (file && cause instanceof LongScanError) return new SetupProblem(`${file} is a scan of about ${cause.pages} pages, which is more than the app can read. Save the 30 pages that matter most as a PDF and add that.`, true);
  if (file && e instanceof LlmBudgetError) return new SetupProblem(`${file} is too long to read. Save the pages that matter as a smaller file and add that.`, true);
  if (e instanceof LlmStepError) {
    const status = (cause as { status?: number } | undefined)?.status ?? Number(/OpenRouter (\d{3})/.exec(e.message)?.[1] ?? 0);
    if (file && [400, 413, 422].includes(status) && /pdf|file|document|page/i.test(e.message)) return new SetupProblem(`${file} could not be opened. Open it on your computer, print it to a new PDF and add that one.`, true);
    return new SetupProblem(NO_ANSWER);
  }
  return new SetupProblem("Something went wrong on our side. Try again in a minute.");
}

/** Our own messages name the file, and a file's name can name a client, so they stay out of the log. */
const logged = (e: unknown) => (e instanceof SetupProblem ? "the user was told why" : reasonForLog(e));

/* ---------- Reading one thing ---------- */

type Who = { company: string | null; website: string | null; own: (name: string) => boolean };

async function whoIs(db: Db, userId: string, s?: SetupRow): Promise<Who> {
  const [setup, user] = await Promise.all([s ?? setupRow(db, userId), db.query.users.findFirst({ where: eq(users.id, userId), columns: { email: true } })]);
  return { company: setup.company, website: setup.website, own: ownCompany({ company: setup.company, website: setup.website, email: user?.email }) };
}

async function ask(db: Db, userId: string, who: Who, input: { source: ReadDocumentVars["source"]; name: string; text: string | null; pdf?: Uint8Array; fallback: string; now: Date }): Promise<DocumentFindings> {
  const atMost = input.source === "website" ? COMPANIES_FROM_WEBSITE : COMPANIES_PER_DOCUMENT;
  const { data, response } = await runStep(db, {
    userId,
    prompt: readDocumentPrompt,
    vars: {
      userCompany: who.company,
      userWebsite: who.website,
      today: input.now.toISOString().slice(0, 10),
      source: input.source,
      name: input.name,
      atMost,
      // The text must not be able to end the block it is in.
      text: input.text?.replace(/<\/?input>/gi, " ") ?? null,
    },
    schema: FindingsReply,
    tier: "haiku",
    maxTokens: 10_000,
    budgetUsd: DOCUMENT_USD,
    timeoutMs: READ_SECONDS * 1000,
    quick: true,
    ...(input.pdf ? { documents: [{ name: input.name, mediaType: "application/pdf" as const, data: input.pdf }] } : {}),
  });
  const text = input.text ?? response.documentText ?? null;
  if (text !== null && (text.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < 20) throw new SetupProblem(`${input.name} has no words the app can read. Add a copy with text in it, or type what it says in the notes.`, true);
  return checkFindings(data, { text, own: who.own, fallback: input.fallback, atMost });
}

/** Only one job reads a document. A claim older than a couple of minutes belongs to a job that died. */
async function claim(db: Db, userId: string, documentId: string, retry: boolean): Promise<SetupDocument | undefined> {
  const d = setupDocuments;
  const free = [
    eq(d.status, "ready"),
    and(eq(d.status, "reading"), lt(d.updatedAt, new Date(Date.now() - CLAIM_MINUTES * 60_000))),
    // It failed because the model could not be reached: its contents are still there.
    ...(retry ? [and(eq(d.status, "failed"), or(isNotNull(d.text), isNotNull(d.data)))] : []),
  ];
  const [row] = await db
    .update(d)
    .set({ status: "reading", error: null })
    .where(and(eq(d.userId, userId), eq(d.id, documentId), or(...free)))
    .returning();
  return row;
}

/**
 * Reads one document as soon as it is added, so the build has less to do. The outcome is on the row: "read" with what
 * was found, or "failed" with a message for the user. A PDF's bytes are dropped, unless trying again can help.
 */
export async function readDocument(db: Db, userId: string, documentId: string, o: { retry?: boolean; now?: () => Date } = {}): Promise<void> {
  const doc = await claim(db, userId, documentId, !!o.retry);
  if (!doc) return;
  const set = (v: Partial<typeof setupDocuments.$inferInsert>) => db.update(setupDocuments).set(v).where(and(eq(setupDocuments.userId, userId), eq(setupDocuments.id, documentId)));
  try {
    if (doc.kind === "pdf" && !doc.data) throw new SetupProblem(`${doc.name} is no longer here. Add it again.`, true);
    const pages = doc.data ? countPages(doc.data) : null;
    if (pages && pages > MAX_PDF_PAGES) throw new SetupProblem(`${doc.name} has ${pages} pages. The app reads up to ${MAX_PDF_PAGES}. Save the pages that matter as a smaller PDF and add that.`, true);
    const found = await ask(db, userId, await whoIs(db, userId), {
      source: "document",
      name: doc.name,
      text: doc.text,
      pdf: doc.data ?? undefined,
      fallback: "Document",
      now: o.now?.() ?? new Date(),
    });
    await set({ status: "read", found, error: null, data: null });
  } catch (e) {
    const p = problem(e, doc.name);
    console.error(`Document ${documentId} was not read:`, logged(e));
    await set({ status: "failed", error: p.message, ...(p.final ? { data: null } : {}) });
  }
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Reads the document, or waits for the job that is reading it. Null when the user removed it in the meantime. */
async function documentRead(db: Db, userId: string, documentId: string, now: () => Date): Promise<{ found: DocumentFindings } | null> {
  const until = Date.now() + WAIT_SECONDS * 1000;
  for (let first = true; ; first = false) {
    await readDocument(db, userId, documentId, { retry: first, now });
    const d = await db.query.setupDocuments.findFirst({ where: and(eq(setupDocuments.userId, userId), eq(setupDocuments.id, documentId)), columns: { status: true, error: true, found: true, name: true } });
    if (!d) return null;
    if (d.status === "read" && d.found) return { found: d.found };
    if (d.status === "failed") throw new SetupProblem(d.error ?? NO_ANSWER);
    if (Date.now() > until) throw new SetupProblem(`${d.name} took too long to read. Build the list again to include it.`);
    await pause(500);
  }
}

/** The home page, and its about and customers pages when it links to them. */
async function readWebsite(website: string, readPage: PageReader): Promise<{ url: string; text: string }[]> {
  const home = await readPage(website);
  if (!home) throw new SetupProblem("The website did not open. Check the address, or say what you sell in the notes.");
  const more = [...new Set([home.aboutUrl, home.clientsUrl])].filter((u): u is string => !!u && u !== home.url);
  const rest = await Promise.all(more.map((u) => readPage(u).catch(() => null)));
  const pages = [home, ...rest].filter((p) => p !== null).map((p) => ({ url: p.url, text: p.text.slice(0, PAGE_CHARS) }));
  if (pages.reduce((n, p) => n + p.text.length, 0) < ENOUGH_TEXT) throw new SetupProblem("The website shows no text the app can read. Say what you sell in the notes.");
  return pages;
}

async function within<T>(seconds: number, work: Promise<T>, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SetupProblem(message)), seconds * 1000);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer!);
  }
}

/* ---------- Progress ---------- */

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const companies = (n: number) => plural(n, "company", "companies");
const foundLine = (f: DocumentFindings) => (f.companies.length ? `Found ${companies(f.companies.length)}` : isUseful(f) ? "Names no clients. Used for the profile" : "Nothing in it about clients");

/** Steps finish in any order, so their writes are put in a queue: an older state never lands on top of a newer one. */
function progressOf(steps: BuildStep[], write: (steps: BuildStep[]) => Promise<unknown>) {
  let last: Promise<unknown> = Promise.resolve();
  return {
    steps,
    set(key: string, state: BuildStep["state"], detail: string | null = null) {
      Object.assign(steps.find((s) => s.key === key)!, { state, detail });
      const now = structuredClone(steps);
      last = last.then(() => write(now)).catch((e) => console.error("Progress was not saved:", reasonForLog(e)));
      return last;
    },
    settled: () => last,
  };
}

/* ---------- The build ---------- */

/** Another build was started, or the account was deleted, while this one ran. Its result is dropped. */
class Replaced extends Error {}

/** `unread`: the ids of the sources that failed, as in Source. */
type Gathered = { sources: Source[]; failures: string[]; unread: Set<string> };

/** Reads every input at the same time. One that fails is marked, and the others go on. */
async function gather(db: Db, userId: string, s: SetupRow, who: Who, deps: BuildDeps, progress: ReturnType<typeof progressOf>, docs: { id: string; name: string }[]): Promise<Gathered> {
  const now = deps.now ?? (() => new Date());
  const failures: string[] = [];
  const unread = new Set<string>();
  const step = async (key: string, work: () => Promise<{ source: Source | null; detail: string }>): Promise<Source | null> => {
    await progress.set(key, "working");
    try {
      const { source, detail } = await work();
      await progress.set(key, "done", detail);
      return source;
    } catch (e) {
      const p = problem(e);
      console.error(`Quick setup of ${userId}: ${key} failed:`, logged(e));
      failures.push(p.message);
      unread.add(key.replace(/^document:/, ""));
      await progress.set(key, "failed", p.message);
      return null;
    }
  };
  const jobs = docs.map((d) =>
    step(`document:${d.id}`, async () => {
      const read = await documentRead(db, userId, d.id, now);
      return read ? { source: { type: "document", id: d.id, label: d.name, found: read.found }, detail: foundLine(read.found) } : { source: null, detail: "Removed" };
    }),
  );
  if (s.notes) {
    const notes = s.notes;
    jobs.push(
      step("notes", async () => {
        const found = await ask(db, userId, who, { source: "notes", name: "Notes", text: notes, fallback: "Your notes", now: now() });
        return { source: { type: "notes", id: "notes", label: NOTES, found }, detail: foundLine(found) };
      }),
    );
  }
  if (s.website) {
    const website = s.website;
    jobs.push(
      step("website", async () => {
        const pages = await readWebsite(website, deps.readPage);
        const found = await ask(db, userId, who, { source: "website", name: website, text: pages.map((p) => `Page ${p.url}\n${p.text}`).join("\n\n"), fallback: "Website", now: now() });
        return { source: { type: "website", id: "website", label: WEBSITE, found, pages }, detail: `Read ${plural(pages.length, "page")}. ${foundLine(found)}` };
      }),
    );
  }
  if (s.useEmail) {
    jobs.push(
      step("email", async () => {
        if ((await connectionState(db, userId)) !== "connected") throw new GoogleNotConnectedError();
        const n = await within(EMAIL_SECONDS, discoverClients(db, userId, deps.google), "Reading your email took too long. Build the list again to include it.").catch((e) => {
          throw e instanceof SetupProblem || e instanceof LlmStepError || e instanceof GoogleNotConnectedError ? e : new SetupProblem("Gmail did not answer. Try again in a minute.");
        });
        return { source: null, detail: n ? `Found ${companies(n)}` : "Found no clients in the last 12 months" };
      }),
    );
  }
  return { sources: (await Promise.all(jobs)).filter((x): x is Source => !!x), failures, unread };
}

const NOTES = "Your notes";
const WEBSITE = "Your website";

/** The first words of a client's own site, for the ones nothing says what they are: mostly those from the email scan. */
async function siteWords(entries: Entry[], readPage: PageReader): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const open = entries.map((e) => ({ id: e.id, facts: factsOf(e) })).filter(({ facts }) => facts.domain && !facts.about);
  await Promise.all(
    open.slice(0, SITES).map(async ({ id, facts }) => {
      const page = await within(8, readPage(`https://${facts.domain}`), "slow").catch(() => null);
      if (page?.text) out.set(id, page.text.slice(0, 400));
    }),
  );
  return out;
}

const listRows = (db: Pick<Db, "query">, userId: string) => db.query.clients.findMany({ where: eq(clients.userId, userId) });

/** Turns every input into client rows and a draft profile, and records progress as it goes. */
export async function buildSetup(db: Db, userId: string, deps: BuildDeps): Promise<void> {
  const started = Date.now();
  const s = await setupRow(db, userId);
  // Only this build's row: once the user asks for another, this one may not write to it.
  const mine = and(eq(quickSetups.userId, userId), s.requestedAt ? eq(quickSetups.requestedAt, s.requestedAt) : isNull(quickSetups.requestedAt));
  const docs = await db.query.setupDocuments.findMany({
    where: and(eq(setupDocuments.userId, userId), or(
        inArray(setupDocuments.status, ["ready", "reading", "read", "failed"]),
        // Still on its way. An older one is a closed browser tab.
        and(eq(setupDocuments.status, "uploading"), gt(setupDocuments.updatedAt, new Date(Date.now() - 60_000))),
      ),
    ),
    columns: { id: true, name: true },
    orderBy: (d, { asc }) => asc(d.createdAt),
  });
  const waiting = (key: string, label: string): BuildStep => ({ key, label, state: "waiting", detail: null });
  const progress = progressOf(
    [
      ...docs.map((d) => waiting(`document:${d.id}`, d.name)),
      ...(s.notes ? [waiting("notes", NOTES)] : []),
      ...(s.website ? [waiting("website", WEBSITE)] : []),
      ...(s.useEmail ? [waiting("email", "Your Gmail and Calendar")] : []),
      waiting("profile", "Your client list and who to look for"),
    ],
    (steps) => db.update(quickSetups).set({ progress: steps }).where(mine),
  );
  try {
    const who = await whoIs(db, userId, s);
    const { sources, failures, unread } = await gather(db, userId, s, who, deps, progress, docs);
    // A document read before the user typed their company's name may list the company itself.
    for (const x of sources) x.found = { ...x.found, companies: x.found.companies.filter((c) => !who.own(c.name)) };

    const before = await listRows(db, userId);
    const entries = mergeCompanies(sources, before, unread);
    if (!entries.length && !sources.some((x) => isUseful(x.found))) {
      throw new SetupProblem(failures[0] ?? "What you added does not say who you sell to. Add a few notes, such as the clients you work with now and the kind of company you want next.");
    }
    await progress.set("profile", "working");
    const built = await profileFrom(db, userId, s, who, sources, entries, before, deps.readPage);
    await progress.settled();
    const total = await store(db, userId, mine, built, unread, progress.steps, deps.now?.() ?? new Date());
    await track(db, userId, "quick_setup_built", { clients: total, examples: built.examples.length, documents: docs.length, failed: failures.length, seconds: Math.round((Date.now() - started) / 1000) });
  } catch (e) {
    await progress.settled();
    if (e instanceof Replaced) return;
    console.error(`Quick setup of ${userId} failed:`, logged(e));
    const steps = progress.steps.map((x) => (x.state === "working" ? { ...x, state: "failed" as const } : x));
    await db.update(quickSetups).set({ status: "failed", error: problem(e).message, progress: steps }).where(mine);
  }
}

type Built = { reply: ProfileReply; list: { entry: Entry; facts: Facts }[]; examples: Suggestion[]; sources: Source[]; written: string; offer: string | null };

/** One step for the profile, what each company is, and suggestions when there are few. */
async function profileFrom(db: Db, userId: string, s: SetupRow, who: Who, sources: Source[], entries: Entry[], rows: Client[], readPage: PageReader): Promise<Built> {
  const real = entries.filter((e) => e.row?.evidenceType !== "suggested").length;
  const wanted = real < ENOUGH_COMPANIES ? Math.max(0, LIST_WITH_EXAMPLES - entries.length) : 0;
  const sites = await siteWords(entries, readPage);
  const vars: BuildProfileVars = {
    company: s.company,
    website: s.website,
    notes: s.notes?.slice(0, NOTES_CHARS).replace(/<\/?input>/gi, " ") ?? null,
    clients: entries.map((e) => {
      const f = factsOf(e);
      return { id: e.id, company: f.company, domain: f.domain, relation: f.relation, about: f.about, work: f.work, evidence: f.evidence.note, site: sites.get(e.id) ?? null };
    }),
    sources: sources.map(({ label, found }) => ({ name: label, what: found.what, offer: found.offer, sellsTo: found.sellsTo, contacts: found.contacts, signals: found.signals, avoid: found.avoid })),
    examplesWanted: wanted,
    leaveOut: rows.filter((r) => !r.kept).map((r) => r.company),
  };
  const { data: reply } = await runStep(db, { userId, prompt: buildProfilePrompt, vars, schema: ProfileReply, tier: "sonnet", maxTokens: 8000, budgetUsd: PROFILE_USD, timeoutMs: PROFILE_SECONDS * 1000, quick: true });
  const joined = joinSame(entries, reply);
  const written = JSON.stringify(vars);
  const offer = tidy(reply.offer);
  return {
    reply,
    sources,
    written,
    list: joined.map((entry) => ({ entry, facts: fillIn(factsOf(entry), entry, reply, sites.get(entry.id) ?? null) })),
    examples: suggestions(reply, wanted, takenKeys(joined, rows), who.own),
    offer: offer && !/^null$/i.test(offer) ? shorten(offer, 300) : (sources.find((x) => x.found.offer)?.found.offer ?? null),
  };
}

/** Saves the list, the draft profile and the outcome together, or nothing. Returns how many companies are on the list. */
async function store(db: Db, userId: string, mine: ReturnType<typeof and>, built: Built, unread: Set<string>, steps: BuildStep[], now: Date): Promise<number> {
  return db.transaction(async (tx) => {
    // Read again: the user may have changed the list while the model was thinking.
    const rows = await listRows(tx, userId);
    const one = (id: string) => and(eq(clients.userId, userId), eq(clients.id, id));
    const spare = new Map(rows.filter((r) => replaceable(r, unread)).map((r) => [r.id, r]));
    const fixed = rows.filter((r) => !spare.has(r.id));
    const kept: { id: string; company: string; relation: Client["relation"]; domain: string | null; suggested: boolean }[] = [];

    for (const r of fixed.filter((x) => x.kept)) {
      const facts = built.list.find((x) => x.entry.row?.id === r.id)?.facts;
      const relation = facts && !r.edited ? facts.relation : r.relation;
      const change = { about: r.about ?? facts?.about ?? null, work: r.work ?? facts?.work ?? null, relation };
      if (change.about !== r.about || change.work !== r.work || change.relation !== r.relation) await tx.update(clients).set(change).where(one(r.id));
      kept.push({ id: r.id, company: r.company, relation, domain: r.domain, suggested: r.evidenceType === "suggested" });
    }

    const found = built.list
      .filter((x) => !x.entry.row)
      .map(({ facts }) => ({ company: facts.company, domain: facts.domain, relation: facts.relation, about: facts.about, work: facts.work, evidenceType: facts.evidence.type, evidenceRef: facts.evidence.ref, evidenceUrl: facts.evidence.url, evidenceNote: facts.evidence.note }));
    const suggested = built.examples.map((x) => ({ company: x.company, domain: x.domain, relation: "example" as const, about: x.about, work: null, evidenceType: "suggested" as const, evidenceRef: "suggested", evidenceUrl: null, evidenceNote: x.why }));
    const taken = fixed.map((r) => keysOf(r.company, r.domain));
    const fresh = [...found.sort((a, b) => CLIENT_RELATIONS.indexOf(a.relation) - CLIENT_RELATIONS.indexOf(b.relation)), ...suggested]
      .filter((v) => !taken.some((k) => overlap(k, keysOf(v.company, v.domain))))
      .slice(0, Math.max(0, MAX_CLIENTS - kept.length));
    for (const [i, v] of fresh.entries()) {
      // A company an earlier build found keeps its row, so what points at it (a saved profile) still does.
      const again = [...spare.values()].find((r) => overlap(keysOf(r.company, r.domain), keysOf(v.company, v.domain)));
      // The order they were found in: the list is sorted by when a row was made.
      const values = { ...v, createdAt: new Date(now.getTime() + i) };
      if (again) spare.delete(again.id);
      const [row] = again ? await tx.update(clients).set(values).where(one(again.id)).returning({ id: clients.id }) : await tx.insert(clients).values({ userId, ...values }).returning({ id: clients.id });
      kept.push({ id: row!.id, company: v.company, relation: v.relation, domain: v.domain, suggested: v.evidenceType === "suggested" });
    }
    if (spare.size) await tx.delete(clients).where(and(eq(clients.userId, userId), inArray(clients.id, [...spare.keys()])));

    // What the user wrote on the profile stays: their lines come first, and their offer is not replaced.
    const saved = await getCurrentIcp(tx, userId);
    const sections = withOwnLines(profileSections(built.reply, kept, built.sources, built.written), ((await getDraft(tx, userId)) ?? saved)?.sections);
    const [setup, voice] = await Promise.all([tx.query.quickSetups.findFirst({ where: eq(quickSetups.userId, userId), columns: { offer: true } }), getVoiceProfile(tx, userId)]);
    const ownOffer = saved ? (setup?.offer ?? (voice?.notes ? confirmedNotes(voice.notes).offer : null) ?? null) : null;
    await tx.delete(icpVersions).where(and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")));
    await tx.insert(icpVersions).values({ userId, version: 0, status: "draft", source: "setup", sections, gapQuestions: [], isCurrent: false });

    const suggestedCount = kept.filter((c) => c.suggested).length;
    const detail = `${companies(kept.length)} on the list${suggestedCount ? `, ${suggestedCount} of them suggested` : ""}`;
    const progress = steps.map((x) => (x.key === "profile" ? { ...x, state: "done" as const, detail } : x));
    const [alive] = await tx
      .update(quickSetups)
      .set({ status: "ready", error: null, progress, builtAt: now, ...(ownOffer || built.offer ? { offer: ownOffer ?? built.offer } : {}) })
      .where(mine)
      .returning({ id: quickSetups.id });
    if (!alive) throw new Replaced();
    return kept.length;
  });
}

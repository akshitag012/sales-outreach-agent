/**
 * The quick setup (/outreach/start and /outreach/profile): the user adds documents, notes, a website and, if they like,
 * their email. The build (quick-setup-build.ts) turns that into a client list and a profile of who to look for. The
 * user checks both on one page and starts the search.
 */
import { and, asc, desc, eq, gte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { getCurrentIcp } from "@/db/queries/scoped";
import { events, leads, quickSetups, researchRuns, setupDocuments, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { connectionState } from "@/lib/google/tokens";
import { clientList, clientView, listTypedClients, type ClientView } from "@/lib/services/clients";
import { getDraft, saveIcp } from "@/lib/services/icp";
import { createRun } from "@/lib/services/research";
import { getVoiceProfile, saveVoiceNotes } from "@/lib/services/voice";
import { MAX_DOCUMENTS, MAX_FILE_BYTES, MAX_TEXT_CHARS } from "@/lib/setup/limits";
import { capText } from "@/lib/setup/text";
import { ContactLineSchema, IcpLineSchema, type BuildStep, type DocumentFindings, type DocumentKind, type IcpSections } from "@/lib/types";
import { BASELINE_VOICE } from "@/prompts/baseline-voice";

export { MAX_DOCUMENTS, MAX_FILE_BYTES, MAX_TEXT_CHARS };
export const MAX_NOTES_CHARS = 20_000;
/** A build that has run this long has died. */
export const BUILD_MINUTES = 6;
export const BUILDS_PER_DAY = 20;

export type SetupRow = typeof quickSetups.$inferSelect;
export type SetupDocument = typeof setupDocuments.$inferSelect;
export type DocumentView = { id: string; name: string; kind: DocumentKind; sizeBytes: number; status: SetupDocument["status"]; error: string | null; found: DocumentFindings | null; /** It failed, and building again reads it once more. */ again: boolean };

/** The parts of the profile the quick setup shows and lets the user change. */
export type ProfileSections = Pick<IcpSections, "whoWeSellTo" | "whyNowSignals" | "whoToContact" | "exclusions">;

export type SetupView = {
  company: string | null;
  website: string | null;
  notes: string | null;
  useEmail: boolean;
  status: SetupRow["status"];
  progress: BuildStep[];
  error: string | null;
  offer: string | null;
  senderName: string | null;
  documents: DocumentView[];
  clients: ClientView[];
  /** The newest profile: the build's draft, or the saved one. Null before the first build. */
  profile: { sections: ProfileSections; saved: boolean } | null;
  gmail: "none" | "connected" | "ended";
  leads: number;
  searching: boolean;
};

/** The user's setup row, made on first use. */
export async function setupRow(db: Db, userId: string): Promise<SetupRow> {
  const find = () => db.query.quickSetups.findFirst({ where: eq(quickSetups.userId, userId) });
  const row = await find();
  if (row) return row;
  const [made] = await db.insert(quickSetups).values({ userId }).onConflictDoNothing({ target: quickSetups.userId }).returning({ id: quickSetups.id });
  if (made) await listTypedClients(db, userId);
  return (await find())!;
}

const buildDied = (s: SetupRow, now: Date) => s.status === "building" && (!s.requestedAt || s.requestedAt.getTime() < now.getTime() - BUILD_MINUTES * 60_000);

export async function setupView(db: Db, userId: string, now = new Date()): Promise<SetupView> {
  // First: opening the setup for the first time can add to the client list.
  const s = await setupRow(db, userId);
  const [user, docs, list, draft, current, gmail, [counted], run] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    db.query.setupDocuments.findMany({ where: eq(setupDocuments.userId, userId), orderBy: asc(setupDocuments.createdAt), columns: { data: false, text: false }, extras: { contents: sql<boolean>`(text is not null or data is not null)`.as("contents") } }),
    clientList(db, userId),
    getDraft(db, userId),
    getCurrentIcp(db, userId),
    connectionState(db, userId),
    db.select({ n: sql<number>`count(*)::int` }).from(leads).where(eq(leads.userId, userId)),
    db.query.researchRuns.findFirst({ where: eq(researchRuns.userId, userId), orderBy: desc(researchRuns.createdAt) }),
  ]);
  const icp = draft ?? current;
  const voice = await getVoiceProfile(db, userId);
  const died = buildDied(s, now);
  return {
    company: s.company,
    website: s.website,
    notes: s.notes,
    useEmail: s.useEmail,
    status: died ? "failed" : s.status,
    progress: s.progress,
    error: died ? "This took too long and was stopped. Try again." : s.error,
    offer: s.offer ?? voice?.notes?.offer ?? null,
    senderName: user?.name ?? null,
    documents: docs.map((d) => ({ id: d.id, name: d.name, kind: d.kind, sizeBytes: d.sizeBytes, status: d.status, error: d.error, found: d.found, again: d.status === "failed" && d.contents })),
    clients: list.map(clientView),
    profile: icp
      ? {
          sections: { whoWeSellTo: icp.sections.whoWeSellTo, whyNowSignals: icp.sections.whyNowSignals, whoToContact: icp.sections.whoToContact, exclusions: icp.sections.exclusions },
          saved: icp.status === "saved",
        }
      : null,
    gmail,
    leads: counted?.n ?? 0,
    searching: run?.status === "queued" || run?.status === "running",
  };
}

/**
 * Whether the user has nothing yet, not even a client list. They go to the first setup screen then. With a list, the
 * leads page opens and says that the search is still to be started: sent back to the first screen, they would be stuck.
 */
export async function needsSetup(db: Db, userId: string): Promise<boolean> {
  if ((await getCurrentIcp(db, userId)) ?? (await getDraft(db, userId))) return false;
  if ((await clientList(db, userId)).length) return false;
  return !(await db.query.leads.findFirst({ where: eq(leads.userId, userId), columns: { id: true } }));
}

const field = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
export const InputsSchema = z.object({ company: field(120), website: field(300), notes: field(MAX_NOTES_CHARS), useEmail: z.boolean().optional() });

export async function saveInputs(db: Db, userId: string, input: z.input<typeof InputsSchema>) {
  const v = InputsSchema.parse(input);
  await setupRow(db, userId);
  const website = v.website ? (/^https?:\/\//i.test(v.website) ? v.website : `https://${v.website}`) : null;
  if (website && !/^https?:\/\/[^/\s]+\.[^/\s]+/i.test(website)) throw new Error("That website address does not look right");
  await db.update(quickSetups).set({ ...v, website }).where(eq(quickSetups.userId, userId));
}

/** Adds a document whose words are already read out of the file. */
export async function addTextDocument(db: Db, userId: string, input: { name: string; kind: DocumentKind; sizeBytes: number; text: string }): Promise<string> {
  const text = capText(input.text);
  if (text.length < 20) throw new Error(`${input.name} has no words the app can read`);
  await roomForOneMore(db, userId);
  const [row] = await db
    .insert(setupDocuments)
    .values({ userId, name: input.name.trim().slice(0, 200) || "Document", kind: input.kind, sizeBytes: input.sizeBytes, text, status: "ready" })
    .returning({ id: setupDocuments.id });
  return row!.id;
}

export class TooManyFilesError extends Error {}

export async function roomForOneMore(db: Db, userId: string) {
  const [n] = await db.select({ n: sql<number>`count(*)::int` }).from(setupDocuments).where(eq(setupDocuments.userId, userId));
  if ((n?.n ?? 0) >= MAX_DOCUMENTS) throw new TooManyFilesError(`You can add up to ${MAX_DOCUMENTS} files. Remove one first.`);
}

export async function removeDocument(db: Db, userId: string, documentId: string) {
  await db.delete(setupDocuments).where(and(eq(setupDocuments.userId, userId), eq(setupDocuments.id, documentId)));
}

/** Marks the build as asked for. The caller queues the job "setup/requested". False when one is already running. */
export async function requestBuild(db: Db, userId: string, now = new Date()): Promise<boolean> {
  const s = await setupRow(db, userId);
  if (s.status === "building" && !buildDied(s, now)) return false;
  // A file the model could not be reached for keeps its contents, and the build tries it again.
  const docs = await db
    .select({ status: setupDocuments.status, kept: sql<boolean>`(${setupDocuments.text} is not null or ${setupDocuments.data} is not null)` })
    .from(setupDocuments)
    .where(eq(setupDocuments.userId, userId));
  const usable = docs.some((d) => d.status !== "uploading" && (d.status !== "failed" || d.kept));
  if (!s.notes && !s.website && !usable && !s.useEmail) throw new Error("Add a document, a few notes or a website first");
  const [today] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.type, "quick_setup_requested"), gte(events.createdAt, new Date(now.getTime() - 86_400_000))));
  if ((today?.n ?? 0) >= BUILDS_PER_DAY) throw new Error(`The list can be built ${BUILDS_PER_DAY} times a day. Try again tomorrow, or change it by hand.`);
  await db.update(quickSetups).set({ status: "building", progress: [], error: null, requestedAt: now }).where(eq(quickSetups.userId, userId));
  await track(db, userId, "quick_setup_requested", { documents: docs.length, notes: !!s.notes, website: !!s.website, email: s.useEmail });
  return true;
}

export const ProfileInput = z.object({
  whoWeSellTo: z.array(IcpLineSchema).max(20),
  whyNowSignals: z.array(IcpLineSchema).max(20),
  whoToContact: z.array(ContactLineSchema).max(20),
  exclusions: z.array(IcpLineSchema).max(20),
  offer: field(400),
  senderName: field(80),
});

/** Saves what the user checked as the current profile. The client list is saved row by row as it is edited. */
export async function saveProfile(db: Db, userId: string, input: z.input<typeof ProfileInput>) {
  const { offer, senderName, ...sections } = ProfileInput.parse(input);
  if (!sections.whoWeSellTo.length) throw new Error("Say what kind of company to look for");
  if (!sections.whoToContact.length) throw new Error("Say which job title to contact");
  await setupRow(db, userId);
  await listTypedClients(db, userId);
  const [list, draft, current] = await Promise.all([clientList(db, userId), getDraft(db, userId), getCurrentIcp(db, userId)]);
  const base = draft ?? current;
  const moreLikeThis: IcpSections["moreLikeThis"] = list
    .filter((c) => c.relation !== "talking")
    .slice(0, 50)
    .map((c) => ({ text: c.company, ...(c.domain ? { domain: c.domain } : {}), evidence: c.relation === "example" ? { type: "guess" } : { type: "client", ref: c.id, label: c.company } }));
  const icp = await saveIcp(db, userId, {
    sections: { ...sections, moreLikeThis, fitScoreRule: base?.sections.fitScoreRule ?? [] },
    gapQuestions: [],
    source: "setup",
  });
  await db.update(quickSetups).set({ offer }).where(eq(quickSetups.userId, userId));
  await db.update(users).set({ name: senderName }).where(eq(users.id, userId));
  const voice = await getVoiceProfile(db, userId);
  if ((voice?.notes?.offer ?? null) !== offer) {
    const notes = voice?.notes ?? BASELINE_VOICE;
    // An emptied offer goes from the voice notes too, or drafts would keep using it.
    await saveVoiceNotes(db, userId, { ...notes, offer: offer ?? undefined, unconfirmed: notes.unconfirmed?.filter((x) => x !== "offer") });
  }
  return icp;
}

/** Starts a search with the saved profile. The caller queues the job "research/run.requested". */
export async function startSearch(db: Db, userId: string, now = new Date()): Promise<string> {
  const run = await createRun(db, userId, { now });
  await track(db, userId, "quick_setup_search", { runId: run.id });
  return run.id;
}

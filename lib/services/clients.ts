/**
 * The user's client list: who they work with now, are in talks with, worked with before, and example companies to find
 * more of. Rows come from the email scan, from documents and notes in the quick setup, or are typed in by the user.
 * Leads are compared with this list, and each one says which client it is like.
 */
import { createHash } from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients } from "@/db/schema";
import { track } from "@/lib/analytics";
import { getCurrentIcp } from "@/db/queries/scoped";
import { normalizeDomain } from "@/lib/domains";
import { companyKey } from "@/lib/services/connections";
import { CLIENT_RELATIONS, type ClientEvidence, type ClientForResearch, type ClientRelation } from "@/lib/types";

export type Client = typeof clients.$inferSelect;
export const MAX_CLIENTS = 100;

/** What the pages show for one client. */
export type ClientView = {
  id: string;
  company: string;
  domain: string | null;
  relation: ClientRelation;
  about: string | null;
  work: string | null;
  nameable: boolean;
  evidence: { type: ClientEvidence; ref: string; url: string | null; note: string | null };
};

export const clientView = (c: Client): ClientView => ({
  id: c.id,
  company: c.company,
  domain: c.domain,
  relation: c.relation,
  about: c.about,
  work: c.work,
  nameable: c.nameable,
  evidence: { type: c.evidenceType, ref: c.evidenceRef, url: c.evidenceUrl, note: c.evidenceNote },
});

const ORDER: ClientRelation[] = ["current", "talking", "past", "example"];

/** The list as the user sees it: without the ones they removed, current clients first. */
export async function clientList(db: Db, userId: string): Promise<Client[]> {
  const rows = await db.query.clients.findMany({ where: and(eq(clients.userId, userId), eq(clients.kept, true)), orderBy: [asc(clients.createdAt), asc(clients.company)] });
  return rows.sort((a, b) => ORDER.indexOf(a.relation) - ORDER.indexOf(b.relation));
}

export const forResearch = (list: Client[]): ClientForResearch[] => list.map((c) => ({ company: c.company, about: c.about, relation: c.relation, work: c.work }));

const text = (max: number) => z.string().trim().max(max).nullish().transform((s) => s || null);
export const ClientInput = z.object({
  company: z.string().trim().min(1, "Write the company's name").max(120),
  domain: text(200),
  relation: z.enum(CLIENT_RELATIONS),
  about: text(120),
  work: text(300),
  nameable: z.boolean().default(false),
});

/** Nobody in talks, and no example, is named in a message, whatever was ticked. */
const mayName = (relation: ClientRelation, nameable: boolean) => nameable && (relation === "current" || relation === "past");

export async function addClient(db: Db, userId: string, input: z.input<typeof ClientInput>): Promise<Client> {
  const v = ClientInput.parse(input);
  const all = await db.query.clients.findMany({ where: eq(clients.userId, userId) });
  const same = all.find((c) => companyKey(c.company) === companyKey(v.company));
  const values = { ...v, domain: normalizeDomain(v.domain), nameable: mayName(v.relation, v.nameable), kept: true, edited: true };
  if (same?.kept) throw new Error(`${same.company} is already on the list. Change that row instead.`);
  if (!same && all.filter((c) => c.kept).length >= MAX_CLIENTS) throw new Error(`The list holds up to ${MAX_CLIENTS} companies. Remove one first.`);
  // Adding a company back that was removed brings its row back, so it keeps where it came from.
  const [row] = same
    ? await db.update(clients).set(values).where(and(eq(clients.userId, userId), eq(clients.id, same.id))).returning()
    : await db.insert(clients).values({ userId, ...values, evidenceType: "user", evidenceRef: "user" }).returning();
  await track(db, userId, "client_added", { relation: v.relation });
  return row!;
}

export async function updateClient(db: Db, userId: string, clientId: string, input: z.input<typeof ClientInput>): Promise<Client> {
  const v = ClientInput.parse(input);
  const [row] = await db
    .update(clients)
    .set({ ...v, domain: normalizeDomain(v.domain), nameable: mayName(v.relation, v.nameable), edited: true })
    .where(and(eq(clients.userId, userId), eq(clients.id, clientId)))
    .returning();
  if (!row) throw new Error("This company is no longer on the list. Reload the page to see the list as it is now.");
  return row;
}

/** Kept as a removed row, so a new scan or build does not bring the company back. */
export async function removeClient(db: Db, userId: string, clientId: string) {
  await db.update(clients).set({ kept: false, edited: true }).where(and(eq(clients.userId, userId), eq(clients.id, clientId)));
}

/**
 * Puts the companies the user typed under "More like this" in the original setup on the list, as examples: that page
 * never asked how they stand to the user. Ones that are on the list, or were removed from it, are left alone.
 */
export async function listTypedClients(db: Db, userId: string): Promise<void> {
  const typed = ((await getCurrentIcp(db, userId))?.sections.moreLikeThis ?? []).filter((l) => l.evidence.type === "answer" && l.text.trim());
  if (!typed.length) return;
  const all = await db.query.clients.findMany({ where: eq(clients.userId, userId) });
  const known = new Set(all.map((c) => companyKey(c.company)));
  const fresh = typed.flatMap((l) => {
    const company = l.text.trim().slice(0, 120);
    const key = companyKey(company);
    if (known.has(key)) return [];
    known.add(key);
    return [{ userId, company, domain: normalizeDomain(l.domain), relation: "example" as const, evidenceType: "user" as const, evidenceRef: "user" }];
  });
  const room = MAX_CLIENTS - all.filter((c) => c.kept).length;
  if (fresh.length && room > 0) await db.insert(clients).values(fresh.slice(0, room));
}

/** Raised when a comparison stores something new: 2 added the headline. Every lead is then compared once more. */
const MATCH_FORMAT = 2;

/** Changes when the client list or the profile does. A lead compared under another key is compared again. */
export async function matchKey(db: Db, userId: string): Promise<string> {
  const [list, icp] = await Promise.all([clientList(db, userId), getCurrentIcp(db, userId)]);
  const facts = list.map((c) => [c.company, c.relation, c.about, c.work]).sort((a, b) => a[0]!.localeCompare(b[0]!));
  return createHash("sha256").update(JSON.stringify([facts, icp?.version ?? 0, MATCH_FORMAT])).digest("hex").slice(0, 16);
}

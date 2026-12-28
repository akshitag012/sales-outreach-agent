/**
 * A private address and password for one client workspace. The admin makes it and sends both to the client, who then sees
 * the leads and drafts of that workspace and nothing else (`requireOutreach` in auth.ts).
 *
 * The password is stored as a scrypt hash. After the right one, the browser gets a signed cookie that names the link and
 * the version of its password, so a new password, or turning the link off, ends every visit at the next click. The link
 * also goes once the client signs in with an account of their own (`upsertUserOnSignIn`): the workspace is theirs then.
 */
import { createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { clientLinks, events, leads, quickSetups, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { LOOKUPS_PER_DAY, LOOKUPS_USED, MIN_PASSWORD } from "@/lib/limits";
import { clientHasSignedIn } from "@/lib/services/workspaces";

export const WRONG_BEFORE_LOCK = 10;
export const LOCK_MINUTES = 15;
export const VISIT_DAYS = 30;
/** Each one is a paid call to the model, on the admin's account. */
export const REWRITES_PER_DAY = 40;
const MAX_PASSWORD = 200;

/** Without letters and digits that look alike. */
const ALPHABET = "abcdefghjkmnpqrstuvwxyz23456789";
const random = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
export const newPassword = () => [random(4), random(4), random(4)].join("-");

/** "Acme Burgers Pvt. Ltd." becomes "acme-burgers-pvt-ltd-k7mqx2vd9h". The random part is what keeps the address private. */
export function slugFor(company: string | null): string {
  const name = (company ?? "").normalize("NFKD").toLowerCase().replace(/[\u0300-\u036f']/g, "").replace(/[^a-z0-9]+/g, "-").slice(0, 40).replace(/^-+|-+$/g, "");
  return [name || "client", random(10)].join("-");
}
const SLUG = /^[a-z0-9-]{10,60}$/;

/* ---------- The password ---------- */

const COST = { N: 2 ** 15, r: 8, p: 1 };
const derive = (password: string, salt: Buffer, o: typeof COST) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize("NFKC"), salt, 32, { ...o, maxmem: 256 * o.N * o.r }, (e, key) => (e ? no(e) : ok(key))));

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ["scrypt", COST.N, COST.r, COST.p, salt.toString("base64url"), (await derive(password, salt, COST)).toString("base64url")].join("$");
}

export async function passwordMatches(password: string, stored: string): Promise<boolean> {
  const [kind, N, r, p, salt, hash] = stored.split("$");
  if (kind !== "scrypt" || !salt || !hash) return false;
  const want = Buffer.from(hash, "base64url");
  const got = await derive(password, Buffer.from(salt, "base64url"), { N: Number(N), r: Number(r), p: Number(p) });
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Spaces around it come from copying it out of a message. */
function checkedPassword(raw: string): string {
  const password = raw.trim();
  if (password.length < MIN_PASSWORD) throw new Error(`Use at least ${MIN_PASSWORD} characters for the password`);
  if (password.length > MAX_PASSWORD) throw new Error(`Use at most ${MAX_PASSWORD} characters for the password`);
  return password;
}

/* ---------- For the admin ---------- */

const OWN_SIGN_IN = "This client has their own sign in, so they do not need a link";

export type LinkView = { slug: string; version: number; lastOpenedAt: Date | null; locked: boolean };

export async function linkOf(db: Db, workspaceId: string, now = new Date()): Promise<LinkView | null> {
  const l = await db.query.clientLinks.findFirst({ where: eq(clientLinks.userId, workspaceId) });
  return l ? { slug: l.slug, version: l.version, lastOpenedAt: l.lastOpenedAt, locked: !!l.lockedUntil && l.lockedUntil > now } : null;
}

/**
 * Whether an admin who has this workspace open can share it: make a link for a client of their own who has no sign in, or
 * change and end a link that is there. Any admin can do the second, so a link never outlives the admin who made it.
 */
export async function canShare(db: Db, adminId: string, workspace: { id: string; createdBy: string | null }): Promise<boolean> {
  if (await linkOf(db, workspace.id)) return true;
  return workspace.createdBy === adminId && !(await clientHasSignedIn(db, workspace.id));
}

/** Makes the link, or gives the one there is a new password. Either way every open visit ends. */
export async function setLink(db: Db, adminId: string, workspaceId: string, rawPassword: string): Promise<{ slug: string; version: number }> {
  const password = checkedPassword(rawPassword);
  if (await clientHasSignedIn(db, workspaceId)) throw new Error(OWN_SIGN_IN);
  const passwordHash = await hashPassword(password);
  const setup = await db.query.quickSetups.findFirst({ where: eq(quickSetups.userId, workspaceId), columns: { company: true } });
  const [row] = await db
    .insert(clientLinks)
    .values({ userId: workspaceId, slug: slugFor(setup?.company ?? null), passwordHash })
    .onConflictDoUpdate({ target: clientLinks.userId, set: { passwordHash, version: sql`${clientLinks.version} + 1`, failedAttempts: 0, lockedUntil: null, updatedAt: new Date() } })
    .returning({ slug: clientLinks.slug, version: clientLinks.version });
  // They may have signed in while the password was being saved.
  if (await clientHasSignedIn(db, workspaceId)) {
    await db.delete(clientLinks).where(eq(clientLinks.userId, workspaceId));
    throw new Error(OWN_SIGN_IN);
  }
  await track(db, adminId, row!.version > 1 ? "client_link_password_changed" : "client_link_created", { userId: workspaceId });
  return row!;
}

export async function removeLink(db: Db, adminId: string, workspaceId: string): Promise<void> {
  const gone = await db.delete(clientLinks).where(eq(clientLinks.userId, workspaceId)).returning({ id: clientLinks.id });
  if (gone.length) await track(db, adminId, "client_link_removed", { userId: workspaceId });
}

/* ---------- For the client ---------- */

/** What the password page may show about an address: whose leads it opens. Null when no link has it. */
export async function linkBySlug(db: Db, slug: string): Promise<{ company: string } | null> {
  if (!SLUG.test(slug)) return null;
  const [row] = await db
    .select({ company: quickSetups.company, name: users.name })
    .from(clientLinks)
    .innerJoin(users, eq(users.id, clientLinks.userId))
    .leftJoin(quickSetups, eq(quickSetups.userId, clientLinks.userId))
    .where(eq(clientLinks.slug, slug));
  return row ? { company: row.company ?? row.name ?? "your company" } : null;
}

const secret = () => {
  const s = process.env.AUTH_SECRET;
  if (!s) throw new Error("AUTH_SECRET is not set");
  return createHmac("sha256", s).update("client-link-visit").digest();
};
const sign = (body: string) => createHmac("sha256", secret()).update(body).digest("base64url");
const token = (slug: string, version: number, until: Date) => {
  const body = `${slug}.${version}.${Math.floor(until.getTime() / 1000)}`;
  return `${body}.${sign(body)}`;
};

export type Entry = { token: string } | { error: "wrong" | "locked" | "gone" };

/**
 * Checks a password. The attempt is counted before the password is looked at, in one statement, so sending many guesses at
 * the same time does not get around the limit.
 */
export async function enterLink(db: Db, slug: string, password: string, now = new Date()): Promise<Entry> {
  if (!SLUG.test(slug)) return { error: "gone" };
  const tries = sql`case when ${clientLinks.lockedUntil} is null then ${clientLinks.failedAttempts} + 1 else 1 end`;
  const until = new Date(now.getTime() + LOCK_MINUTES * 60_000).toISOString();
  const [link] = await db
    .update(clientLinks)
    .set({ failedAttempts: tries, lockedUntil: sql`case when ${tries} >= ${WRONG_BEFORE_LOCK} then ${until}::timestamptz end` })
    .where(and(eq(clientLinks.slug, slug), or(isNull(clientLinks.lockedUntil), lte(clientLinks.lockedUntil, now))))
    .returning();
  if (!link) return { error: (await linkBySlug(db, slug)) ? "locked" : "gone" };
  const typed = password.trim();
  if (!typed || typed.length > MAX_PASSWORD || !(await passwordMatches(typed, link.passwordHash))) return { error: link.lockedUntil ? "locked" : "wrong" };
  // Only for the password that was checked: a new one may have been set in the meantime.
  const [open] = await db
    .update(clientLinks)
    .set({ failedAttempts: 0, lockedUntil: null, lastOpenedAt: now })
    .where(and(eq(clientLinks.id, link.id), eq(clientLinks.version, link.version)))
    .returning({ version: clientLinks.version });
  if (!open) return { error: "wrong" };
  await track(db, link.userId, "client_link_opened", {});
  return { token: token(link.slug, open.version, new Date(now.getTime() + VISIT_DAYS * 86_400_000)) };
}

/** The link a cookie is from, when this app signed it. The visit may have ended. */
function readToken(value: string | undefined): { slug: string; version: number; until: number } | null {
  const m = /^([a-z0-9-]{10,60})\.(\d{1,9})\.(\d{1,12})\.([\w-]{43})$/.exec(value ?? "");
  if (!m) return null;
  const want = Buffer.from(sign(`${m[1]}.${m[2]}.${m[3]}`));
  const got = Buffer.from(m[4]!);
  return want.length === got.length && timingSafeEqual(want, got) ? { slug: m[1]!, version: Number(m[2]), until: Number(m[3]) * 1000 } : null;
}

/** The workspace a cookie opens, or, once the visit has ended, the address where the client can type the password again. */
export async function visitOf(db: Db, cookie: string | undefined, now = new Date()): Promise<{ workspaceId: string; slug: string } | { ended: string } | null> {
  const t = readToken(cookie);
  if (!t) return null;
  if (t.until <= now.getTime()) return { ended: t.slug };
  const link = await db.query.clientLinks.findFirst({ where: and(eq(clientLinks.slug, t.slug), eq(clientLinks.version, t.version)), columns: { userId: true, slug: true } });
  return link ? { workspaceId: link.userId, slug: link.slug } : { ended: t.slug };
}

/** Notes that the client looked at their leads, at most every 10 minutes. */
export async function noteVisit(db: Db, workspaceId: string, now = new Date()): Promise<void> {
  const before = new Date(now.getTime() - 10 * 60_000);
  await db.update(clientLinks).set({ lastOpenedAt: now }).where(and(eq(clientLinks.userId, workspaceId), or(isNull(clientLinks.lastOpenedAt), lt(clientLinks.lastOpenedAt, before))));
}

/* ---------- What a client may spend ---------- */

/**
 * Takes one of the day's paid calls. The row of the link is locked first, so calls sent at the same time wait for each
 * other and cannot all pass on the same count. Returns a way to give it back, or null when the day's number is used.
 */
async function takeOne(db: Db, workspaceId: string, type: string, perDay: number, now: Date): Promise<(() => Promise<unknown>) | null> {
  const id = await db.transaction(async (tx) => {
    const [link] = await tx.select({ id: clientLinks.id }).from(clientLinks).where(eq(clientLinks.userId, workspaceId)).for("update");
    if (!link) throw new Error("This link no longer works. Ask the person who sent it for a new one.");
    const used = await tx.$count(events, and(eq(events.userId, workspaceId), eq(events.type, type), gt(events.createdAt, new Date(now.getTime() - 86_400_000))));
    if (used >= perDay) return null;
    const [row] = await tx.insert(events).values({ userId: workspaceId, type, payload: {}, createdAt: now }).returning({ id: events.id });
    return row!.id;
  });
  return id === null ? null : () => db.delete(events).where(and(eq(events.userId, workspaceId), eq(events.id, id)));
}

export class RewritesUsedError extends Error {
  constructor() {
    super(`Drafts can be written again ${REWRITES_PER_DAY} times a day. Change the text yourself, or try again tomorrow.`);
  }
}

/** Asks for drafts for a client on a private link, within the day's number. It only counts when a draft is to be written. */
export async function countRewrite(db: Db, workspaceId: string, ask: () => Promise<string[]>, now = new Date()): Promise<string[]> {
  const giveBack = await takeOne(db, workspaceId, "client_link_rewrite", REWRITES_PER_DAY, now);
  if (!giveBack) throw new RewritesUsedError();
  let leadIds: string[] = [];
  try {
    leadIds = await ask();
    return leadIds;
  } finally {
    if (!leadIds.length) await giveBack();
  }
}

/** The lead then says why it has no email draft, with a button to try again. */
export const DAY_USED = "The drafts for the day are used up";
export async function draftTomorrow(db: Db, workspaceId: string, leadId: string): Promise<void> {
  await db.update(leads).set({ draftError: DAY_USED }).where(and(eq(leads.userId, workspaceId), eq(leads.id, leadId)));
}

/** Looks for an email address for a client on a private link. Unlike the limit on web searches, this counts Apollo and Hunter too. */
export async function countLookup<T>(db: Db, workspaceId: string, look: () => Promise<T>, now = new Date()): Promise<T> {
  const giveBack = await takeOne(db, workspaceId, "client_link_lookup", LOOKUPS_PER_DAY, now);
  if (!giveBack) throw new Error(LOOKUPS_USED);
  try {
    return await look();
  } catch (e) {
    await giveBack();
    throw e;
  }
}

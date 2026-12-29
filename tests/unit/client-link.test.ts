import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import { clientLinks, events, quickSetups, users } from "@/db/schema";
import { deleteAllUserData, upsertUserOnSignIn } from "@/db/queries/users";
import { LOOKUPS_PER_DAY } from "@/lib/limits";
import { problemOf } from "@/lib/log";
import { ADDRESSES_PER_DAY, canShare, countDrafts, countLookup, enterLink, hashPassword, linkBySlug, linkOf, LOCK_MINUTES, newPassword, noteVisit, passwordMatches, removeLink, REWRITES_PER_DAY, setLink, slugFor, visitOf, VISIT_DAYS, WRONG_BEFORE_LOCK } from "@/lib/services/client-link";
import { createWorkspace } from "@/lib/services/workspaces";
import { track } from "@/lib/analytics";
import { createUser, testDb } from "../helpers";

const NOW = new Date("2026-12-28T10:00:00Z");
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
const PASSWORD = "maple-river-42";

let db: Db;
let adminId: string;
let n = 0;
/** A client workspace with a link. */
async function shared(company = "Acme Burgers", password = PASSWORD) {
  const id = await createWorkspace(db, adminId, { company: `${company} ${++n}`, email: null });
  return { id, slug: (await setLink(db, adminId, id, password)).slug };
}
async function visit(slug: string, now = NOW, password = PASSWORD) {
  const r = await enterLink(db, slug, password, now);
  if ("error" in r) throw new Error(r.error);
  return r.token;
}

beforeAll(async () => {
  vi.stubEnv("AUTH_SECRET", "a secret for the tests");
  db = await testDb();
  adminId = (await createUser(db, "admin@example.com")).id;
});
beforeEach(() => void vi.stubEnv("AUTH_SECRET", "a secret for the tests"));

describe("the password", () => {
  it("is stored as a hash with its own salt", async () => {
    const [a, b] = [await hashPassword(PASSWORD), await hashPassword(PASSWORD)];
    expect(a).not.toContain(PASSWORD);
    expect(a).not.toBe(b);
    expect(await passwordMatches(PASSWORD, a)).toBe(true);
    expect(await passwordMatches(`${PASSWORD}!`, a)).toBe(false);
    expect(await passwordMatches(PASSWORD, "not a hash")).toBe(false);
  });

  it("is suggested without characters that look alike, and differs each time", () => {
    const all = Array.from({ length: 50 }, newPassword);
    expect(new Set(all).size).toBe(50);
    for (const p of all) expect(p).toMatch(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){2}$/);
  });

  it("needs 8 characters", async () => {
    const id = await createWorkspace(db, adminId, { company: "Short", email: null });
    await expect(setLink(db, adminId, id, " 1234567 ")).rejects.toThrow("at least 8");
    expect(await linkOf(db, id)).toBeNull();
  });
});

describe("the address", () => {
  it("has the client's name and a part nobody can guess", () => {
    expect(slugFor("Café Olé & Sons Pvt. Ltd.")).toMatch(/^cafe-ole-sons-pvt-ltd-[a-z2-9]{10}$/);
    expect(slugFor("日本")).toMatch(/^client-[a-z2-9]{10}$/);
    expect(slugFor(null)).toMatch(/^client-/);
    expect(slugFor("x".repeat(300)).length).toBeLessThanOrEqual(60);
    expect(slugFor("Acme")).not.toBe(slugFor("Acme"));
  });

  it("tells the password page whose leads it opens, and nothing for another address", async () => {
    const a = await shared("Bluefin Cafes");
    expect((await linkBySlug(db, a.slug))?.company).toMatch(/^Bluefin Cafes/);
    expect(await linkBySlug(db, "bluefin-cafes-aaaaaaaaaa")).toBeNull();
    expect(await linkBySlug(db, "' or 1=1 --")).toBeNull();
  });
});

describe("opening a link", () => {
  it("opens the client's own workspace and no other", async () => {
    const [a, b] = [await shared(), await shared("Copperleaf Bank", "another-password")];
    expect(await enterLink(db, b.slug, PASSWORD, NOW)).toEqual({ error: "wrong" });
    expect(await visitOf(db, await visit(a.slug), NOW)).toEqual({ workspaceId: a.id, slug: a.slug });
    expect(await visitOf(db, await visit(b.slug, NOW, " another-password "), NOW)).toEqual({ workspaceId: b.id, slug: b.slug });
    expect((await linkOf(db, a.id))?.lastOpenedAt).toEqual(NOW);
  });

  it("refuses a cookie that was changed or that this app did not sign", async () => {
    const [a, b] = [await shared(), await shared()];
    const good = await visit(a.slug);
    const [slug, version, until, sig] = good.split(".") as [string, string, string, string];
    for (const bad of [
      undefined,
      "",
      "x",
      [b.slug, version, until, sig].join("."),
      [slug, "2", until, sig].join("."),
      [slug, version, String(Number(until) + 1), sig].join("."),
      [slug, version, until, "A".repeat(43)].join("."),
      [slug, version, until].join("."),
      a.id,
    ]) {
      expect(await visitOf(db, bad, NOW), String(bad)).toBeNull();
    }
    vi.stubEnv("AUTH_SECRET", "another secret");
    expect(await visitOf(db, good, NOW)).toBeNull();
  });

  it("ends after 30 days, and goes back to the password page", async () => {
    const a = await shared();
    const token = await visit(a.slug);
    expect(await visitOf(db, token, later(VISIT_DAYS * 24 * 60 - 1))).toMatchObject({ workspaceId: a.id });
    expect(await visitOf(db, token, later(VISIT_DAYS * 24 * 60 + 1))).toEqual({ ended: a.slug });
  });

  it("ends when the password changes or the link is turned off", async () => {
    const a = await shared();
    const first = await visit(a.slug);
    expect(await setLink(db, adminId, a.id, "a-new-password")).toEqual({ slug: a.slug, version: 2 });
    expect(await visitOf(db, first, NOW)).toEqual({ ended: a.slug });
    expect(await enterLink(db, a.slug, PASSWORD, NOW)).toEqual({ error: "wrong" });
    const second = await visit(a.slug, NOW, "a-new-password");
    await removeLink(db, adminId, a.id);
    expect(await visitOf(db, second, NOW)).toEqual({ ended: a.slug });
    expect(await enterLink(db, a.slug, "a-new-password", NOW)).toEqual({ error: "gone" });
    // A new link never opens for an old cookie, and has a new address.
    const { slug } = await setLink(db, adminId, a.id, "a-new-password");
    expect(slug).not.toBe(a.slug);
    expect(await visitOf(db, second, NOW)).toEqual({ ended: a.slug });
  });

  it("goes with the workspace", async () => {
    const a = await shared();
    const token = await visit(a.slug);
    await deleteAllUserData(db, a.id, {} as never);
    expect(await db.query.users.findFirst({ where: eq(users.id, a.id) })).toBeUndefined();
    expect(await db.query.clientLinks.findFirst({ where: eq(clientLinks.userId, a.id) })).toBeUndefined();
    expect(await visitOf(db, token, NOW)).toEqual({ ended: a.slug });
  });
});

describe("guessing the password", () => {
  it("locks the link after 10 wrong ones, for 15 minutes, and a right one starts the count again", async () => {
    const a = await shared();
    for (let i = 1; i < WRONG_BEFORE_LOCK; i++) expect(await enterLink(db, a.slug, `guess ${i}`, NOW)).toEqual({ error: "wrong" });
    await visit(a.slug);
    for (let i = 1; i < WRONG_BEFORE_LOCK; i++) expect(await enterLink(db, a.slug, `guess ${i}`, NOW)).toEqual({ error: "wrong" });
    expect(await enterLink(db, a.slug, "guess 10", NOW)).toEqual({ error: "locked" });
    expect(await enterLink(db, a.slug, PASSWORD, later(1))).toEqual({ error: "locked" });
    expect((await linkOf(db, a.id, later(1)))?.locked).toBe(true);
    // Afterwards there are 10 tries again.
    expect(await enterLink(db, a.slug, "guess 11", later(LOCK_MINUTES + 1))).toEqual({ error: "wrong" });
    await visit(a.slug, later(LOCK_MINUTES + 1));
  });

  it("counts guesses sent at the same time", async () => {
    const a = await shared();
    const all = await Promise.all(Array.from({ length: 25 }, (_, i) => enterLink(db, a.slug, `guess ${i}`, NOW)));
    expect(all.filter((r) => "error" in r && r.error === "wrong")).toHaveLength(WRONG_BEFORE_LOCK - 1);
    expect(await enterLink(db, a.slug, PASSWORD, NOW)).toEqual({ error: "locked" });
  });

  it("leaves an open visit alone while it is locked, and a new password unlocks it", async () => {
    const a = await shared();
    const token = await visit(a.slug);
    for (let i = 0; i < WRONG_BEFORE_LOCK; i++) await enterLink(db, a.slug, "guess", NOW);
    expect(await visitOf(db, token, NOW)).toMatchObject({ workspaceId: a.id });
    await setLink(db, adminId, a.id, "a-new-password");
    await visit(a.slug, NOW, "a-new-password");
  });
});

describe("the rest", () => {
  it("is not offered for a client who signs in with their own account", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "*");
    const id = await createWorkspace(db, adminId, { company: "Helio Health", email: "someone@helio.example" });
    await track(db, id, "signed_up", {});
    await expect(setLink(db, adminId, id, PASSWORD)).rejects.toThrow("their own sign in");
  });

  it("ends once the client signs in with an account of their own", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "*");
    const id = await createWorkspace(db, adminId, { company: "Kestrel Labs", email: "owner@kestrel.example" });
    const { slug } = await setLink(db, adminId, id, PASSWORD);
    const token = await visit(slug);
    expect((await upsertUserOnSignIn(db, { email: "owner@kestrel.example" })).id).toBe(id);
    expect(await visitOf(db, token, NOW)).toEqual({ ended: slug });
    expect(await enterLink(db, slug, PASSWORD, NOW)).toEqual({ error: "gone" });
    await expect(setLink(db, adminId, id, PASSWORD)).rejects.toThrow("their own sign in");
    expect(await linkOf(db, id)).toBeNull();
  });

  it("can be shared by any admin until the client has a sign in, and only when an admin made the workspace", async () => {
    const own = await createUser(db, `own${++n}@example.com`);
    const other = (await createUser(db, `other${++n}@example.com`)).id;
    const id = await createWorkspace(db, adminId, { company: "Pebble Freight", email: null });
    expect(await canShare(db, { id: own.id, createdBy: null })).toBe(false);
    expect(await canShare(db, { id, createdBy: adminId })).toBe(true);
    await setLink(db, adminId, id, PASSWORD);
    await removeLink(db, other, id);
    await setLink(db, other, id, PASSWORD);
    await track(db, id, "signed_up", {});
    expect(await canShare(db, { id, createdBy: adminId })).toBe(false);
  });

  it("ends when the admin who made it deletes their data, also where the client has an email", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "*");
    const leaving = (await createUser(db, `leaving${++n}@example.com`)).id;
    const id = await createWorkspace(db, leaving, { company: "Quillstone", email: "owner@quillstone.example" });
    const { slug } = await setLink(db, leaving, id, PASSWORD);
    await deleteAllUserData(db, leaving, {} as never);
    expect(await enterLink(db, slug, PASSWORD, NOW)).toEqual({ error: "gone" });
    expect(await db.query.users.findFirst({ where: eq(users.id, id) })).toBeDefined();
  });

  it("allows 40 rewrites a day in each workspace, and counts only drafts that are written", async () => {
    const [a, b] = [await shared(), await shared()];
    const [one, none] = [async () => ["a lead"], async () => []];
    await db.insert(events).values(Array.from({ length: REWRITES_PER_DAY - 1 }, () => ({ userId: a.id, type: "client_link_rewrite", payload: {}, createdAt: NOW })));
    expect(await countDrafts(db, a.id, "rewrite", none, later(1))).toEqual([]);
    await expect(countDrafts(db, a.id, "rewrite", () => Promise.reject(new Error("Lead not found")), later(1))).rejects.toThrow("Lead not found");
    expect(await countDrafts(db, a.id, "rewrite", one, later(1))).toEqual(["a lead"]);
    const asked = vi.fn(one);
    await expect(countDrafts(db, a.id, "rewrite", asked, later(1))).rejects.toThrow("40 times a day");
    expect(asked).not.toHaveBeenCalled();
    await countDrafts(db, b.id, "rewrite", one, later(1));
    expect(await countDrafts(db, a.id, "rewrite", one, later(24 * 60 + 2))).toEqual(["a lead"]);
    // New addresses have a number of their own, so rewrites do not use it up.
    for (let i = 0; i < ADDRESSES_PER_DAY; i++) await countDrafts(db, a.id, "address", one, later(1));
    await expect(countDrafts(db, a.id, "address", asked, later(1))).rejects.toThrow("40 new addresses a day");
    expect(asked).not.toHaveBeenCalled();
  });

  it("keeps to the day's number when everything is asked for at once", async () => {
    const a = await shared();
    const paid = vi.fn(async () => ["a lead"]);
    const all = await Promise.allSettled(Array.from({ length: REWRITES_PER_DAY + 25 }, () => countDrafts(db, a.id, "rewrite", paid, NOW)));
    expect(all.filter((r) => r.status === "fulfilled")).toHaveLength(REWRITES_PER_DAY);
    expect(paid).toHaveBeenCalledTimes(REWRITES_PER_DAY);

    const look = vi.fn(async () => null);
    await expect(countLookup(db, a.id, () => Promise.reject(new Error("The search did not finish.")), NOW)).rejects.toThrow("did not finish");
    const looks = await Promise.allSettled(Array.from({ length: LOOKUPS_PER_DAY + 15 }, () => countLookup(db, a.id, look, NOW)));
    expect(looks.filter((r) => r.status === "fulfilled")).toHaveLength(LOOKUPS_PER_DAY);
    expect(look).toHaveBeenCalledTimes(LOOKUPS_PER_DAY);
  });

  it("spends nothing for a link that was just turned off", async () => {
    const a = await shared();
    await removeLink(db, adminId, a.id);
    const paid = vi.fn(async () => ["a lead"]);
    await expect(countDrafts(db, a.id, "rewrite", paid, NOW)).rejects.toThrow("no longer works");
    expect(paid).not.toHaveBeenCalled();
  });

  it("never shows the database's own message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const e = await db.query.users.findFirst({ where: eq(users.id, "x") }).catch((err: unknown) => err);
    expect(problemOf(e)).toBe("This could not be saved. Try again in a minute.");
    // The same error from a second copy of Drizzle, which a production build can hold.
    expect(problemOf(Object.assign(new Error("Failed query: select ..."), { query: "select ...", params: ["x"] }))).toBe("This could not be saved. Try again in a minute.");
    expect(problemOf(new Error("Lead not found"))).toBe("Lead not found");
  });

  it("notes when the client last looked", async () => {
    const a = await shared();
    await visit(a.slug);
    await noteVisit(db, a.id, later(5));
    expect((await linkOf(db, a.id))?.lastOpenedAt).toEqual(NOW);
    await noteVisit(db, a.id, later(20));
    expect((await linkOf(db, a.id))?.lastOpenedAt).toEqual(later(20));
    expect((await db.query.quickSetups.findFirst({ where: eq(quickSetups.userId, a.id) }))?.company).toMatch(/^Acme/);
  });
});

/** A client on a private link may do only what is listed here. Anything new is refused until it is added on purpose. */
describe("what a private link reaches", () => {
  const ALLOWED: Record<string, string[]> = {
    "app/(app)/drafts/actions.ts": ["approveAction", "feedbackAction", "markSentAction", "skipAction"],
    "app/api/leads/find-email/route.ts": ["POST"],
    "app/outreach/(in)/actions.ts": ["answeredAction", "approveWithoutGmailAction", "describeCompaniesAction", "likeLeadAction", "rejectLeadAction", "repliedAction", "restoreDraftAction", "setEmailAction", "warmIntroAction", "writeDraftsAction"],
    "app/outreach/(in)/layout.tsx": ["SignedInLayout"],
    "app/outreach/(in)/page.tsx": ["LeadsPage"],
    "app/outreach/c/[slug]/page.tsx": ["ClientDoor"],
  };
  it("is the leads page and what can be done to a lead", () => {
    const root = join(import.meta.dirname, "../..");
    const found: Record<string, string[]> = {};
    for (const f of readdirSync(join(root, "app"), { recursive: true, encoding: "utf8" })) {
      if (!/\.tsx?$/.test(f)) continue;
      const src = readFileSync(join(root, "app", f), "utf8");
      const names = src
        .split(/^(?=export (?:default )?async function )/m)
        .filter((part) => /^export/.test(part) && /\b(requireOutreach|clientVisit)\(/.test(part))
        .map((part) => /function (\w+)/.exec(part)![1]!);
      if (names.length) found[`app/${f}`] = names.sort();
    }
    expect(found).toEqual(ALLOWED);
  });
});

import { readFileSync } from "node:fs";
import { and, DrizzleQueryError, eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import { deleteAllUserData, getUser, upsertUserOnSignIn } from "@/db/queries/users";
import * as s from "@/db/schema";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { saveConnection } from "@/lib/google/tokens";
import { createWorkspace, mayDeleteWorkspace } from "@/lib/services/workspaces";
import { createUser, testDb } from "../helpers";

/** Who is signed in, and which workspace the cookie opens. */
const at = vi.hoisted(() => ({ db: null as unknown, real: "", open: "", queued: [] as unknown[], cookie: [] as unknown[] }));
vi.mock("@/auth", async () => {
  const { getUser } = await import("@/db/queries/users");
  return {
    ACT_AS_COOKIE: "act_as",
    requireUser: async () => {
      const db = at.db as Db;
      const [realUser, user] = [(await getUser(db, at.real))!, (await getUser(db, at.open || at.real))!];
      return { db, user, realUser, role: "admin", actingAs: user.id !== realUser.id };
    },
  };
});
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("next/navigation", () => ({ redirect: () => {}, unstable_rethrow: () => {} }));
vi.mock("next/headers", () => ({ cookies: async () => ({ set: (...a: unknown[]) => at.cookie.push(a), delete: (n: string) => at.cookie.push([n, null]) }) }));
vi.mock("@/lib/jobs", () => ({ enqueue: async (name: string, data: unknown) => void at.queued.push([name, data]) }));

import { addTextDocumentAction, buildAction, deleteWorkspaceAction, openWorkspaceAction, removeClientAction, removeDocumentAction, saveInputsAction, updateClientAction } from "@/app/outreach/(in)/start/actions";

let db: Db;
let me: string;
let acme: string;
let bank: string;

beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  me = (await createUser(db, "maya@halden.test")).id;
  acme = await createWorkspace(db, me, { company: "Acme Burgers" });
  bank = await createWorkspace(db, me, { company: "Copperleaf Bank" });
  Object.assign(at, { db, real: me, open: acme, queued: [], cookie: [] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const form = (v: Record<string, string>) => {
  const fd = new FormData();
  for (const [k, x] of Object.entries(v)) fd.set(k, x);
  return fd;
};
const names = async () => (await db.select({ name: s.users.name, email: s.users.email }).from(s.users)).length;
const connect = (userId: string) => saveConnection(db, userId, { accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000), scope: "gmail.readonly" }, "client@helio.test");

describe("Two clients open in two windows", () => {
  it("deletes only the client the page shows", async () => {
    at.open = bank;
    await deleteWorkspaceAction(form({ confirm: "DELETE", workspace: acme }));
    await deleteWorkspaceAction(form({ confirm: "DELETE" }));
    await deleteWorkspaceAction(form({ confirm: "delete", workspace: bank }));
    expect(await names()).toBe(3);
    await deleteWorkspaceAction(form({ confirm: "DELETE", workspace: bank }));
    expect([!!(await getUser(db, acme)), !!(await getUser(db, bank))]).toEqual([true, false]);
  });

  it("refuses files and changes made on the page of the other one", async () => {
    at.open = bank;
    const doc = { name: "Acme proposal.docx", kind: "word" as const, sizeBytes: 10, text: "Proposal for Acme Burgers, 4 November 2026" };
    const client = { company: "Helio Health", relation: "past" as const, domain: null, about: null, work: null };
    for (const r of [
      await addTextDocumentAction({ ...doc, workspace: acme }),
      await removeDocumentAction({ workspace: acme, id: crypto.randomUUID() }),
      await updateClientAction({ ...client, workspace: acme, id: crypto.randomUUID() }),
      await removeClientAction({ workspace: acme, id: crypto.randomUUID() }),
    ]) expect(r.error).toContain("Another client was opened in a different tab");
    expect(await db.select().from(s.setupDocuments)).toEqual([]);
    expect((await addTextDocumentAction({ ...doc, workspace: bank })).error).toBeUndefined();
    expect((await db.select().from(s.setupDocuments)).map((d) => d.userId)).toEqual([bank]);
  });
});

describe("Client workspaces", () => {
  it("belong to the client from their first sign in, and an admin can then not delete them", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "*");
    const id = await createWorkspace(db, me, { company: "Helio Health", email: "ravi@helio.test" });
    const row = async () => (await getUser(db, id))!;
    expect(await mayDeleteWorkspace(db, me, await row())).toBe(true);
    expect(await upsertUserOnSignIn(db, { email: "Ravi@helio.test", name: "Ravi Menon" })).toEqual({ id, isNew: false });
    await upsertUserOnSignIn(db, { email: "ravi@helio.test" });
    expect(await db.query.events.findMany({ where: and(eq(s.events.userId, id), eq(s.events.type, "signed_up")) })).toHaveLength(1);
    expect(await mayDeleteWorkspace(db, me, await row())).toBe(false);
    at.open = id;
    await deleteWorkspaceAction(form({ confirm: "DELETE", workspace: id }));
    expect(await row()).toBeTruthy();
  });

  it("cannot be deleted by an admin once Gmail is connected, or by another admin", async () => {
    expect(await mayDeleteWorkspace(db, bank, (await getUser(db, acme))!)).toBe(false);
    await connect(acme);
    expect(await mayDeleteWorkspace(db, me, (await getUser(db, acme))!)).toBe(false);
  });

  it("go with the admin who made them, except the ones a client can sign in to", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "*");
    const own = await createWorkspace(db, me, { company: "Helio Health", email: "ravi@helio.test" });
    await db.insert(s.setupDocuments).values({ userId: acme, name: "Secret.docx", kind: "word", sizeBytes: 1, text: "x" });
    const stranger = await createUser(db, "someone@else.test");
    await deleteAllUserData(db, me, fixtureGoogle());
    expect((await db.select({ id: s.users.id }).from(s.users)).map((u) => u.id).sort()).toEqual([own, stranger.id].sort());
    expect(await db.select().from(s.setupDocuments)).toEqual([]);
  });

  it("say when the email given for them may not sign in", async () => {
    vi.stubEnv("ALLOWED_EMAILS", "maya@halden.test");
    await expect(createWorkspace(db, me, { company: "Helio Health", email: "ravi@helio.test" })).rejects.toThrow("ALLOWED_EMAILS");
    await expect(createWorkspace(db, me, { company: "Helio Health" })).resolves.toBeTruthy();
  });

  it("leave a record when they are opened, and other accounts do not open from the switcher", async () => {
    const stranger = await createUser(db, "someone@else.test");
    await openWorkspaceAction({ id: stranger.id });
    expect(at.cookie).toEqual([["act_as", null]]);
    await openWorkspaceAction({ id: bank });
    expect(at.cookie.at(-1)).toEqual(["act_as", bank, expect.anything()]);
    const seen = await db.query.events.findMany({ where: eq(s.events.type, "admin_opened_workspace") });
    expect(seen.map((e) => [e.userId, e.payload])).toEqual([[me, { userId: bank }], [bank, { by: "maya@halden.test" }]]);
  });
});

describe("What an admin's request can do", () => {
  it("never turns on, or leaves on, a search of the client's mailbox", async () => {
    await db.update(s.quickSetups).set({ useEmail: true }).where(eq(s.quickSetups.userId, acme));
    expect(await buildAction({ workspace: acme, company: "Acme Burgers", notes: "We work with Helio Health" })).toEqual({});
    expect((await db.query.quickSetups.findFirst({ where: eq(s.quickSetups.userId, acme) }))!.useEmail).toBe(false);
  });

  it("keeps what was typed out of the log and the page when the database fails", async () => {
    const log: string[] = [];
    vi.spyOn(console, "error").mockImplementation((...a) => void log.push(a.join(" ")));
    at.db = new Proxy(db, {
      get(t, k) {
        if (k !== "update") return Reflect.get(t, k) as unknown;
        return () => {
          throw new DrizzleQueryError("update quick_setups set notes = $1", ["Secret talks with Copperleaf Bank"], new Error("connection lost"));
        };
      },
    });
    const r = await saveInputsAction({ workspace: acme, notes: "Secret talks with Copperleaf Bank" });
    expect(r).toEqual({ error: "This could not be saved. Try again in a minute." });
    expect(log.join()).toContain("connection lost");
    expect(log.join()).not.toContain("Secret");
  });
});

describe("The migration, on clients found before it", () => {
  it("does not call a company with only a proposal a current client, and keeps removed ones removed", async () => {
    const values = { userId: me, evidenceRef: "m1" };
    await db.insert(s.clients).values([
      { ...values, company: "Copperleaf Bank", evidenceType: "proposal" },
      { ...values, company: "Acme Burgers", evidenceType: "invoice" },
      { ...values, company: "Helio Health", evidenceType: "invoice", kept: false },
    ]);
    const updates = readFileSync("db/migrations/0015_quick_setup.sql", "utf8").split("--> statement-breakpoint").filter((x) => /^UPDATE/m.test(x));
    expect(updates).toHaveLength(2);
    for (const u of updates) await db.execute(sql.raw(u));
    const rows = await db.query.clients.findMany({ orderBy: (c, { asc }) => asc(c.company) });
    expect(rows.map((c) => [c.company, c.relation, c.edited])).toEqual([["Acme Burgers", "current", false], ["Copperleaf Bank", "talking", false], ["Helio Health", "current", true]]);
  });
});

import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { givesAway, namesCompany, withoutName } from "@/lib/client-names";
import { gate } from "@/lib/gate";
import { isConnected, saveConnection } from "@/lib/google/tokens";
import { GoogleAccessEndedError } from "@/lib/google/types";
import { fixtureGoogle, fixtureMailbox, resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { addClient, type Client } from "@/lib/services/clients";
import { approveMessage, draftLead, draftLeads, markMessageSent, requestDrafts, similarWorkFor } from "@/lib/services/drafts";
import { syncGmail } from "@/lib/services/tracking";
import type { ClientMatch } from "@/lib/types";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import type { QualityCheckVars } from "@/prompts/quality-check";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("draft_writer", undefined);
  vi.restoreAllMocks();
});

describe("Finding a client's name in a text", () => {
  it("finds the whole name however it is written, and leaves everyday words alone", () => {
    expect(namesCompany("We trained managers at ACME BURGERS last year", "Acme Burgers Pvt. Ltd.")).toBe(true);
    expect(namesCompany("Your target for next year", "Target")).toBe(false);
    expect(namesCompany("Work with Target stores", "Target")).toBe(true);
    expect(namesCompany("A burger chain", "Acme Burgers")).toBe(false);
  });

  it("sees part of a name or the web address as giving the client away", () => {
    expect(givesAway("Sessions for Acme managers", "Acme Burgers")).toBe(true);
    expect(givesAway("Sessions for zestyfoods staff", "ZF Limited", "zestyfoods.test")).toBe(true);
    expect(givesAway("Sessions for burger chain managers", "Acme Burgers")).toBe(false);
  });

  it("takes the name out, or gives nothing when part of it stays", () => {
    expect(withoutName("Trained 140 managers for Acme Burgers Pvt Ltd in Pune", "Acme Burgers")).toBe("Trained 140 managers for the client in Pune");
    expect(withoutName("The Acme Way, for new managers", "Acme Burgers")).toBeNull();
  });
});

describe("Work a message may mention", () => {
  const client = (o: Partial<Client>) => ({ company: "Acme Burgers", domain: null, relation: "current", about: "Quick service restaurant chain", work: "Training for 140 store managers at Acme Burgers", nameable: false, ...o }) as Client;
  const match = (o: Partial<ClientMatch> = {}): ClientMatch => ({ why: "w", client: "Acme Burgers", relation: "current", strength: "close", key: "k", ...o });

  it("describes a client without the name, unless the user allowed it", () => {
    expect(similarWorkFor(match(), [client({})])).toEqual({ what: "Quick service restaurant chain", relation: "current", work: "Training for 140 store managers at the client", name: null });
    expect(similarWorkFor(match({ strength: "partial" }), [client({ relation: "past", nameable: true })])).toEqual({
      what: "Quick service restaurant chain",
      relation: "past",
      work: "Training for 140 store managers at Acme Burgers",
      name: "Acme Burgers",
    });
  });

  it("mentions nothing for companies in talks, examples, a weak match, or a client no longer on the list", () => {
    for (const relation of ["talking", "example"] as const) expect(similarWorkFor(match({ relation }), [client({ relation, nameable: true })])).toBeNull();
    // The list decides, also when the match was made before the relation changed.
    expect(similarWorkFor(match({ relation: "current" }), [client({ relation: "talking" })])).toBeNull();
    expect(similarWorkFor(match({ strength: "none" }), [client({})])).toBeNull();
    expect(similarWorkFor(match(), [])).toBeNull();
    expect(similarWorkFor(null, [client({})])).toBeNull();
    expect(similarWorkFor(match(), [client({ about: "The Acme restaurant chain" })])).toBeNull();
  });
});

async function write(userId: string, leadId: string, deps: Parameters<typeof draftLead>[3]) {
  await draftLead(db, userId, leadId, deps);
  return (await db.select().from(s.messages).where(and(eq(s.messages.userId, userId), eq(s.messages.leadId, leadId))))[0]!;
}

/** A user without Google, and one lead with an email address that was compared with a client. */
async function noGoogle(o: { nameable?: boolean } = {}) {
  const u = await createUser(db, "nogoogle@acme.test");
  await addClient(db, u.id, { company: "Acme Burgers", relation: "current", about: "Quick service restaurant chain", work: "Training for store managers", nameable: o.nameable ?? false });
  const [lead] = await db
    .insert(s.leads)
    .values({
      userId: u.id, company: "Mosaic Coffee", domain: "mosaic.test", stakeholderName: "Ravi Menon", title: "Head of Operations", email: "ravi.menon@mosaic.test", emailSource: "https://mosaic.test/team",
      reason: "Mosaic Coffee opened its 60th cafe on 3 December.", reasonUrl: "https://news.example.test/mosaic", reasonDate: "2026-12-03",
      clientMatch: { why: "w", client: "Acme Burgers", relation: "current", strength: "close", key: "k" },
    })
    .returning();
  await db.insert(s.evidence).values({ userId: u.id, leadId: lead!.id, url: "https://news.example.test/mosaic", kind: "reason", quote: lead!.reason, publishedOn: "2026-12-03" });
  return { user: u, lead: lead!, deps: { google: fixtureGoogle(), checkUrl: fixtureCheckUrl, now: () => new Date("2026-12-21T10:00:00Z") } };
}

describe("Drafts for a user without Google", () => {
  it("writes without prior contact, passes the similar work, and logs no error", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { user, lead, deps } = await noGoogle();
    const msg = await write(user.id, lead.id, deps);
    expect(msg.status).toBe("drafted");
    const v = readInput<DraftWriterVars>(fixtureLog().find((r) => r.step === "draft_writer")!.user);
    expect(v.priorContact).toEqual([]);
    expect(v.similarWork).toEqual({ what: "Quick service restaurant chain", relation: "current", work: "Training for store managers", name: null });
    // The quality check gets the same, so it can fail a draft that says more about the client than this.
    const check = readInput<QualityCheckVars>(fixtureLog().find((r) => r.step === "quality_check")!.user);
    expect(check.similarWork).toEqual(v.similarWork);
    expect(check).toHaveProperty("senderProof");
    expect(log).not.toHaveBeenCalled();
  });

  it("never shows the made up address of a client workspace to the model", async () => {
    const { user, lead, deps } = await noGoogle();
    await db.update(s.users).set({ email: "0b0e@client.invalid" }).where(eq(s.users.id, user.id));
    await write(user.id, lead.id, deps);
    expect(JSON.stringify(fixtureLog())).not.toContain("client.invalid");
  });

  it("sends back a draft that names a client the user has not allowed, and accepts one they have", async () => {
    const named = { json: { subject: "New cafes", body: "Hi Ravi, Mosaic Coffee opened its 60th cafe on 3 December. We train store managers at Acme Burgers. Is this useful for you?" } };
    for (const nameable of [false, true]) {
      setFixtureHandler("draft_writer", () => named);
      const { user, lead, deps } = await noGoogle({ nameable });
      const msg = await write(user.id, lead.id, deps);
      const said = (msg.quality?.reasons ?? []).some((r) => r.includes("a client you have not allowed in messages"));
      expect(said).toBe(!nameable);
      db = await testDb();
    }
  });

  it("keeps the name out whatever else mentions it: feedback, a guess, an example email, a short name, a removed client", async () => {
    const body = (text: string) => ({ json: { subject: "New cafes", body: `Hi Ravi, Mosaic Coffee opened its 60th cafe on 3 December. ${text} Is this useful for you?` } });
    const flagged = async (text: string, before: (o: Awaited<ReturnType<typeof noGoogle>>) => Promise<unknown> = async () => {}) => {
      db = await testDb();
      fixtureLog().length = 0;
      setFixtureHandler("draft_writer", () => body(text));
      const o = await noGoogle();
      await before(o);
      const msg = await write(o.user.id, o.lead.id, o.deps);
      return (msg.quality?.reasons ?? []).some((r) => r.includes("a client you have not allowed in messages"));
    };
    const full = "We train store managers at Acme Burgers.";
    const note = async ({ user }: Awaited<ReturnType<typeof noGoogle>>) => {
      const [lead] = await db.insert(s.leads).values({ userId: user.id, company: "Zesty Foods" }).returning();
      const [m] = await db.insert(s.messages).values({ userId: user.id, leadId: lead!.id, channel: "email", generatedText: "Hi", status: "superseded" }).returning();
      await db.insert(s.feedbackNotes).values({ userId: user.id, messageId: m!.id, text: "Never mention Acme Burgers by name." });
    };
    expect(await flagged(full, note)).toBe(true);
    expect(await flagged(full, ({ lead }) => db.update(s.leads).set({ reasonGuess: "Like Acme Burgers, it may need training." }).where(eq(s.leads.id, lead.id)))).toBe(true);
    // The guess that names the client does not reach the writer either.
    expect(fixtureLog().find((r) => r.step === "draft_writer")!.user).not.toContain("Like Acme Burgers");
    expect(await flagged("We train store managers at Acme.")).toBe(true);
    expect(await flagged(full, () => db.update(s.clients).set({ kept: false }))).toBe(true);
    // Words that are the lead's own, or only start a sentence, give no one away.
    const like = (company: string) => async ({ user }: Awaited<ReturnType<typeof noGoogle>>) => addClient(db, user.id, { company, relation: "past", about: null, work: null, domain: null });
    expect(await flagged("Mosaic could train its managers this way.", like("Mosaic Bank"))).toBe(false);
    expect(await flagged("Would that help Ravi?", like("Ravi Foods"))).toBe(false);
    expect(await flagged("Bright start to the year.", like("Bright Foods"))).toBe(false);
  });

  it("renews the token once when Google no longer takes it, and says what to do when access has ended", async () => {
    const { user, lead, deps } = await noGoogle();
    const msg = await write(user.id, lead.id, deps);
    await saveConnection(db, user.id, { accessToken: "old", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000), scope: "x" }, "me@acme.test");
    const google = fixtureGoogle();
    const createDraft = vi.fn(async (token: string) => {
      if (token === "old") throw Object.assign(new Error("Google API failed with HTTP 401"), { status: 401 });
      return { draftId: "d1", messageId: "m1", threadId: "t1" };
    });
    const ended = { ...google, createDraft, refreshAccessToken: async () => Promise.reject(new GoogleAccessEndedError()) } as unknown as typeof google;
    await expect(approveMessage(db, user.id, msg.id, {}, { ...deps, google: ended })).rejects.toThrow("The app can no longer reach your Gmail");
    expect(await isConnected(db, user.id)).toBe(false);
    await saveConnection(db, user.id, { accessToken: "old", refreshToken: "r", expiresAt: new Date(Date.now() + 3_600_000), scope: "x" }, "me@acme.test");
    const renewed = { ...google, createDraft, refreshAccessToken: async () => ({ accessToken: "new", refreshToken: null, expiresAt: new Date(Date.now() + 3_600_000), scope: "x" }) } as unknown as typeof google;
    expect(await approveMessage(db, user.id, msg.id, {}, { ...deps, google: renewed })).toMatchObject({ status: "approved", gmailDraftId: "d1" });
  });

  it("approves an email without a Gmail draft, which can then be marked as sent", async () => {
    const { user, lead, deps } = await noGoogle();
    const msg = await write(user.id, lead.id, deps);
    await expect(approveMessage(db, user.id, msg.id, {}, deps)).rejects.toThrow("Connect Gmail again, then approve it once more");
    const approved = await approveMessage(db, user.id, msg.id, { body: `${msg.generatedText} Thanks.` }, deps, { saveToGmail: false });
    expect(approved).toMatchObject({ status: "approved", gmailDraftId: null, gmailThreadId: null });
    expect(approved.approvedText).toMatch(/Thanks\.$/);
    await markMessageSent(db, user.id, approved.id);
    const after = (await db.query.leads.findFirst({ where: eq(s.leads.id, lead.id) }))!;
    expect(after.outreachStatus).toBe("sent");
    expect(after.nextTouchAt).toBeTruthy();
    const types = (await db.select().from(s.events).where(eq(s.events.userId, user.id))).map((e) => e.type);
    expect(types).toContain("message_sent_detected");
    expect(types).not.toContain("gmail_draft_created");
  });

  it("checks the owner of the draft before anything else", async () => {
    const { user, lead, deps } = await noGoogle();
    const msg = await write(user.id, lead.id, deps);
    const other = await createUser(db, "other@other.test");
    await expect(approveMessage(db, other.id, msg.id, {}, deps, { saveToGmail: false })).rejects.toThrow("Draft not found");
  });
});

describe("Drafts for a user with Google", () => {
  it("still makes a Gmail draft by default, makes none when told not to, and the mail sync leaves that one alone", async () => {
    const { user, google } = await userWithIcp(db);
    const deps = { google, checkUrl: fixtureCheckUrl };
    const add = async (company: string) => {
      const [l] = await db.insert(s.leads).values({ userId: user.id, company, domain: `${company.toLowerCase()}.test`, stakeholderName: "Ravi Menon", title: "Head of HR", email: `ravi@${company.toLowerCase()}.test`, emailSource: "x", reason: `${company} opened an office.`, reasonUrl: "https://news.example.test/a" }).returning();
      return write(user.id, l!.id, deps);
    };
    const [a, b] = [await add("Mosaic"), await add("Crispwell")];
    const before = fixtureMailbox("founder@acme.test").drafts.size;
    expect((await approveMessage(db, user.id, a.id, {}, deps)).gmailDraftId).toBeTruthy();
    expect((await approveMessage(db, user.id, b.id, {}, deps, { saveToGmail: false })).gmailDraftId).toBeNull();
    expect(fixtureMailbox("founder@acme.test").drafts.size).toBe(before + 1);
    await syncGmail(db, user.id, deps);
    const rows = await db.select().from(s.messages).where(and(eq(s.messages.userId, user.id), eq(s.messages.id, b.id)));
    expect(rows[0]!.status).toBe("approved");
  });

  it("writes for three leads at once and never more", async () => {
    const { user, google } = await userWithIcp(db);
    await db.insert(s.leads).values(Array.from({ length: 7 }, (_, i) => ({ userId: user.id, company: `Company ${i}`, linkedinUrl: `https://www.linkedin.com/in/person-${i}`, stakeholderName: "Ravi Menon", reason: "It opened an office.", reasonUrl: "https://news.example.test/a" })));
    let [now, most] = [0, 0];
    const slow = async () => {
      most = Math.max(most, ++now);
      await new Promise((r) => setTimeout(r, 15));
      now--;
    };
    const ids = await requestDrafts(db, user.id);
    expect(ids).toHaveLength(7);
    await draftLeads(db, user.id, ids, { google }, { before: slow });
    expect(most).toBe(3);
    expect(await db.select().from(s.messages).where(eq(s.messages.userId, user.id))).toHaveLength(7);
  });

  it("a gate lets the next piece in when one fails", async () => {
    const through = gate(1);
    const all = await Promise.allSettled([through(() => Promise.reject(new Error("no"))), through(async () => 2), through(async () => 3)]);
    expect(all.map((r) => r.status)).toEqual(["rejected", "fulfilled", "fulfilled"]);
  });
});

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureGoogle, fixtureMailbox, resetFixtureMailboxes } from "@/lib/google/fixture";
import { assertSelfAddressed, recipients, sendSelfDigest, setRawSender } from "@/lib/google/self-digest";
import type { Digest } from "@/lib/services/tracking";
import { connectedUser, createUser, testDb } from "../helpers";

let db: Db;
let sent: { token: string; raw: string }[];
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  sent = [];
  setRawSender(async (token, raw) => {
    sent.push({ token, raw });
    return { id: `m${sent.length}` };
  });
});
afterEach(() => setRawSender(undefined));

const EMAIL = "founder@acme.test";
const digest: Digest = {
  awaitingApproval: [{ company: "Copperleaf Bank", stepNumber: 0, channel: "email" }],
  followUpsDue: [{ company: "Helio Health", stepNumber: 1 }],
  replies: [{ company: "Ridgeline Learning", at: "2026-12-09T08:00:00Z" }],
  outOfOffice: [],
};
const optIn = (userId: string, on = true) => db.update(s.users).set({ digestEmailEnabled: on }).where(eq(s.users.id, userId));
const decode = (raw: string) =>
  raw.replace(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=]+)/g, (_, b64: string) => Buffer.from(b64, "base64").toString("utf8"));

describe("Daily digest email to yourself (T5)", () => {
  it("sends nothing when the user has not opted in, or has opted out", async () => {
    const { user, google } = await connectedUser(db, EMAIL);
    expect(await sendSelfDigest(db, user.id, { google, digest })).toEqual({ sent: false, skipped: "not opted in" });
    await optIn(user.id);
    await optIn(user.id, false);
    expect(await sendSelfDigest(db, user.id, { google, digest })).toEqual({ sent: false, skipped: "not opted in" });
    expect(sent).toEqual([]);
  });

  it("opted in: one message from and to the user's own Gmail, with the same lists as the home page", async () => {
    const { user, google } = await connectedUser(db, EMAIL);
    await optIn(user.id);
    const res = await sendSelfDigest(db, user.id, { google, digest });
    expect(res.sent).toBe(true);
    expect(sent).toHaveLength(1);
    expect(recipients(sent[0]!.raw)).toEqual([EMAIL]);
    expect(sent[0]!.raw).toMatch(new RegExp(`^From: ${EMAIL}\\r\\nTo: ${EMAIL}\\r\\n`));
    const body = decode(sent[0]!.raw);
    expect(body).toContain("Subject: Outreach today: 1 draft to approve, 1 follow up due, 1 reply");
    expect(body).toContain("- Copperleaf Bank: first outreach (email)");
    expect(body).toContain("- Helio Health: follow up 1");
    expect(body).toContain("- Ridgeline Learning");
    expect(body).toContain("/drafts");
    expect(body).toContain("/settings");
  });

  it("sends nothing when there is nothing to report", async () => {
    const { user, google } = await connectedUser(db, EMAIL);
    await optIn(user.id);
    const empty: Digest = { awaitingApproval: [], followUpsDue: [], replies: [], outOfOffice: [] };
    expect(await sendSelfDigest(db, user.id, { google, digest: empty })).toEqual({ sent: false, skipped: "nothing to report" });
    expect(sent).toEqual([]);
  });

  it("refuses when the Gmail account no longer matches the connected one", async () => {
    const { user, google } = await connectedUser(db, EMAIL);
    await optIn(user.id);
    await db.update(s.googleConnections).set({ googleEmail: "someone-else@example.com" }).where(eq(s.googleConnections.userId, user.id));
    const res = await sendSelfDigest(db, user.id, { google, digest });
    expect(res.sent).toBe(false);
    expect(sent).toEqual([]);
  });

  it("cannot address anyone else: a company name cannot add a header, and extra recipients are refused", async () => {
    const { user, google } = await connectedUser(db, EMAIL);
    await optIn(user.id);
    const sneaky: Digest = { ...digest, replies: [{ company: "Evil Co\r\nBcc: victim@example.com", at: "" }] };
    await sendSelfDigest(db, user.id, { google, digest: sneaky });
    expect(recipients(sent[0]!.raw)).toEqual([EMAIL]);

    const ok = `From: ${EMAIL}\r\nTo: ${EMAIL}\r\nSubject: x\r\n\r\nbody`;
    expect(() => assertSelfAddressed(ok, EMAIL)).not.toThrow();
    for (const bad of [
      `To: ${EMAIL}, other@example.com\r\n\r\nx`,
      `To: ${EMAIL}\r\nCc: other@example.com\r\n\r\nx`,
      `To: ${EMAIL}\r\nBcc: other@example.com\r\n\r\nx`,
      `To: other@example.com\r\n\r\nx`,
      `To: ${EMAIL},\r\n other@example.com\r\n\r\nx`,
    ]) {
      expect(() => assertSelfAddressed(bad, EMAIL)).toThrow(/only go to your own address/);
    }
  });

  it("without a Gmail connection nothing is sent, and one user's opt-in never sends to another user", async () => {
    const lone = await createUser(db, "lone@acme.test");
    await optIn(lone.id);
    expect(await sendSelfDigest(db, lone.id, { google: fixtureGoogle(), digest })).toEqual({ sent: false, skipped: "Gmail not connected" });

    const a = await connectedUser(db, EMAIL);
    const b = await connectedUser(db, "other@beta.test");
    await optIn(a.user.id);
    await sendSelfDigest(db, b.user.id, { google: b.google, digest });
    await sendSelfDigest(db, a.user.id, { google: a.google, digest });
    expect(sent.map((x) => recipients(x.raw))).toEqual([[EMAIL]]);
  });

  it("in sample-data mode the digest lands in the user's own sample mailbox", async () => {
    setRawSender(undefined);
    const before = process.env.USE_FIXTURES;
    process.env.USE_FIXTURES = "1";
    try {
      const { user, google } = await connectedUser(db, EMAIL);
      await optIn(user.id);
      await sendSelfDigest(db, user.id, { google, digest });
      const mine = fixtureMailbox(EMAIL).messages.filter((m) => m.id.startsWith("self-digest"));
      expect(mine).toHaveLength(1);
      expect(mine[0]!.to).toEqual([EMAIL]);
    } finally {
      if (before === undefined) delete process.env.USE_FIXTURES;
      else process.env.USE_FIXTURES = before;
    }
  });
});

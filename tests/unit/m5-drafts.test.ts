import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { fixtureGoogle, fixtureMailbox, resetFixtureMailboxes } from "@/lib/google/fixture";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { fixtureCheckUrl } from "@/lib/links";
import {
  DraftError,
  addFeedback,
  approveMessage,
  draftLead,
  draftLeads,
  listQueue,
  markMessageSent,
  rejectDraft,
  requestDrafts,
} from "@/lib/services/drafts";
import { createRun, executeRun, type ResearchDeps } from "@/lib/services/research";
import { editDistance, wordCount } from "@/lib/text";
import type { DraftWriterVars } from "@/prompts/draft-writer";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  setFixtureHandler("draft_writer", undefined);
  setFixtureHandler("quality_check", undefined);
});

const EMAIL = "founder@acme.test";

async function withLeads() {
  const { user, google } = await userWithIcp(db, EMAIL);
  const deps: ResearchDeps = { google, checkUrl: fixtureCheckUrl };
  const run = await createRun(db, user.id);
  await executeRun(db, run.id, deps);
  const rows = await db.select().from(s.leads).where(eq(s.leads.runId, run.id));
  return { user, google, deps, rows };
}

async function draftAll(userId: string, deps: ResearchDeps) {
  const ids = await requestDrafts(db, userId);
  await draftLeads(db, userId, ids, deps);
  return db.select().from(s.messages).where(eq(s.messages.userId, userId));
}

const lead = (rows: (typeof s.leads.$inferSelect)[], company: string) => rows.find((l) => l.company === company)!;
const writerCalls = () => fixtureLog().filter((r) => r.step === "draft_writer");

describe("M5 acceptance: drafts and approval (D1 to D7)", () => {
  it("drafts an email and a LinkedIn message where both exist, within the D1 limits, opening with the reason (D1, D2)", async () => {
    const { user, deps, rows } = await withLeads();
    expect(rows).toHaveLength(10);
    const msgs = await draftAll(user.id, deps);
    const contactable = rows.filter((l) => l.email || l.linkedinUrl);
    // One message per channel we can reach the lead on: email, LinkedIn, or both.
    for (const l of rows) {
      const mine = msgs.filter((m) => m.leadId === l.id).map((m) => m.channel).sort();
      expect(mine).toEqual([...(l.email ? ["email"] : []), ...(l.linkedinUrl ? ["linkedin"] : [])].sort());
    }
    expect(rows.filter((l) => l.email && l.linkedinUrl).length).toBeGreaterThan(0);
    expect(msgs).toHaveLength(rows.filter((l) => l.email).length + rows.filter((l) => l.linkedinUrl).length);
    for (const m of msgs) {
      const l = rows.find((x) => x.id === m.leadId)!;
      expect(m.status).toBe("drafted");
      expect(m.quality?.pass).toBe(true);
      expect(m.generatedText).toContain(l.reason!);
      if (m.channel === "email") {
        expect(m.toEmail).toBe(l.email);
        expect(m.subject).toBeTruthy();
        expect(wordCount(m.generatedText)).toBeLessThan(EMAIL_MAX_WORDS);
      } else {
        expect(l.linkedinUrl).toBeTruthy();
        expect(m.subject).toBeNull();
        expect(m.generatedText.length).toBeLessThan(LINKEDIN_MAX_CHARS);
      }
    }
    // Leads saved before R5 required a profile can have no channel: not drafted, and the user sees why.
    const [old] = await db.insert(s.leads).values({ userId: user.id, company: "Old Lead" }).returning();
    await draftAll(user.id, deps);
    const oldAfter = (await db.query.leads.findFirst({ where: eq(s.leads.id, old!.id) }))!;
    expect(oldAfter.draftError).toMatch(/No email or LinkedIn/);
    expect(oldAfter.outreachStatus).toBe("not_contacted");
    const after = await db.select().from(s.leads).where(eq(s.leads.userId, user.id));
    expect(after.filter((l) => l.outreachStatus === "drafted")).toHaveLength(contactable.length);
    // Writer on Sonnet, quality check on Haiku, both logged with their prompt version.
    const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, user.id));
    expect(calls.filter((c) => c.step === "draft_writer").every((c) => c.model.includes("sonnet"))).toBe(true);
    expect(calls.filter((c) => c.step === "quality_check").every((c) => c.model.includes("haiku"))).toBe(true);
    expect(calls.filter((c) => c.step === "quality_check")).toHaveLength(msgs.length);
  });

  it("mentions earlier contact found in Gmail or Calendar (D2)", async () => {
    const { user, deps, rows } = await withLeads();
    const copper = lead(rows, "Copperleaf Bank");
    fixtureMailbox(EMAIL).messages.push({
      id: "prior-1",
      threadId: "prior-t1",
      from: "rhea@copperleaf.test",
      to: [EMAIL],
      cc: [],
      subject: "Workshop for our managers",
      snippet: "Could you send dates?",
      body: "Could you send dates?",
      date: new Date(Date.now() - 200 * 86_400_000).toISOString(),
      labelIds: ["INBOX"],
    });
    const msg = (await draftLead(db, user.id, copper.id, deps))!;
    const vars = readInput<DraftWriterVars>(writerCalls().at(-1)!.user);
    expect(vars.priorContact).toEqual([expect.objectContaining({ kind: "email", subject: "Workshop for our managers" })]);
    expect(msg.generatedText).toContain("Workshop for our managers");
    // No prior contact for another company.
    fixtureLog().length = 0;
    await draftLead(db, user.id, lead(rows, "Ridgeline Learning").id, deps);
    expect(readInput<DraftWriterVars>(writerCalls().at(-1)!.user).priorContact).toEqual([]);
  });

  it("rewrites a draft that fails the quality check once, and flags one that fails twice (D3)", async () => {
    const { user, deps, rows } = await withLeads();
    const helio = lead(rows, "Helio Health");

    let checks = 0;
    setFixtureHandler("quality_check", () => ({ json: checks++ === 0 ? { pass: false, reasons: ["Claims a client that is not in the evidence."] } : { pass: true, reasons: [] } }));
    const fixed = (await draftLead(db, user.id, helio.id, deps))!;
    expect(fixed.status).toBe("drafted");
    expect(fixed.quality).toEqual({ pass: true, reasons: [], attempts: 2 });
    expect(writerCalls()).toHaveLength(2);
    expect(readInput<DraftWriterVars>(writerCalls()[1]!.user).fixFromLastAttempt).toEqual(["Claims a client that is not in the evidence."]);

    // A draft waiting for approval is left alone; only a cleared one is drafted again.
    expect(await draftLead(db, user.id, helio.id, deps)).toBeNull();
    await db.update(s.messages).set({ status: "superseded" }).where(eq(s.messages.id, fixed.id));
    fixtureLog().length = 0;
    setFixtureHandler("quality_check", () => ({ json: { pass: false, reasons: ["Two asks."] } }));
    const flagged = (await draftLead(db, user.id, helio.id, deps))!;
    expect(flagged.status).toBe("flagged");
    expect(flagged.quality).toEqual({ pass: false, reasons: ["Two asks."], attempts: 2 });
    expect(writerCalls()).toHaveLength(2);
    // The new draft replaced the old one: one active draft per lead.
    const active = await db
      .select()
      .from(s.messages)
      .where(and(eq(s.messages.leadId, helio.id)));
    expect(active.filter((m) => m.status === "drafted" || m.status === "flagged")).toHaveLength(1);
    expect(active.filter((m) => m.status === "superseded")).toHaveLength(1);
  });

  it("enforces the word limit in code before the quality check (D1)", async () => {
    const { user, deps, rows } = await withLeads();
    const long = Array.from({ length: 150 }, () => "word").join(" ");
    setFixtureHandler("draft_writer", () => ({ json: { subject: "Hello", body: `Copperleaf Bank ${long}` } }));
    const msg = (await draftLead(db, user.id, lead(rows, "Copperleaf Bank").id, deps))!;
    expect(msg.status).toBe("flagged");
    expect(msg.quality?.reasons[0]).toMatch(/must be under 120/);
    expect(fixtureLog().filter((r) => r.step === "quality_check")).toHaveLength(0);
  });

  it("marks the lead failed when the writer returns invalid JSON twice", async () => {
    const { user, deps, rows } = await withLeads();
    setFixtureHandler("draft_writer", () => ({ text: "not json" }));
    const helio = lead(rows, "Helio Health");
    await expect(draftLead(db, user.id, helio.id, deps)).rejects.toThrow();
    const after = (await db.query.leads.findFirst({ where: eq(s.leads.id, helio.id) }))!;
    expect(after.draftError).toMatch(/Drafting failed/);
    expect(after.draftRequestedAt).toBeNull();
    expect((await listQueue(db, user.id)).failed.map((l) => l.id)).toContain(helio.id);
  });

  it("approving an email creates a Gmail draft addressed to the lead and stores its ID (D5, D7)", async () => {
    const { user, deps, rows } = await withLeads();
    const msgs = await draftAll(user.id, deps);
    const email = msgs.find((m) => m.channel === "email")!;
    const approved = await approveMessage(db, user.id, email.id, {}, deps);
    expect(approved.status).toBe("approved");
    expect(approved.gmailDraftId).toBeTruthy();
    expect(approved.approvedText).toBe(email.generatedText);
    expect(approved.editDistance).toBe(0);
    const draft = fixtureMailbox(EMAIL).drafts.get(approved.gmailDraftId!)!;
    expect(draft.message.to).toEqual([email.toEmail]);
    expect(draft.message.subject).toBe(email.subject);
    expect(draft.message.body).toBe(email.generatedText);
    // Still a draft: nothing appeared in the sent mail.
    expect(fixtureMailbox(EMAIL).messages.some((m) => m.id === draft.messageId)).toBe(false);
    const l = (await db.query.leads.findFirst({ where: eq(s.leads.id, email.leadId) }))!;
    expect(l.outreachStatus).toBe("approved");
    const ev = await db.select().from(s.events).where(eq(s.events.userId, user.id));
    expect(ev.find((e) => e.type === "draft_approved")!.payload).toMatchObject({ edited: false, editDistance: 0 });
    expect(ev.some((e) => e.type === "gmail_draft_created")).toBe(true);
    expect(rows.length).toBe(10);
  });

  it("stores the generated text, the approved text and the edit distance when edited (D7)", async () => {
    const { user, deps } = await withLeads();
    const msgs = await draftAll(user.id, deps);
    const email = msgs.find((m) => m.channel === "email")!;
    const body = email.generatedText.replace("a 20 minute discovery call", "a 15 minute discovery call");
    const approved = await approveMessage(db, user.id, email.id, { body, subject: email.subject }, deps);
    expect(approved.generatedText).toBe(email.generatedText);
    expect(approved.approvedText).toBe(body);
    expect(approved.editDistance).toBe(editDistance(email.generatedText, body));
    expect(approved.editDistance).toBeGreaterThan(0);
    await expect(approveMessage(db, user.id, email.id, {}, deps)).rejects.toThrow(DraftError);
  });

  it("approves a LinkedIn message without touching Gmail, and Mark as sent schedules follow up 1 (T4, T6)", async () => {
    const { user, deps } = await withLeads();
    const msgs = await draftAll(user.id, deps);
    const li = msgs.find((m) => m.channel === "linkedin")!;
    const before = fixtureMailbox(EMAIL).drafts.size;
    const approved = await approveMessage(db, user.id, li.id, {}, deps);
    expect(approved.gmailDraftId).toBeNull();
    expect(fixtureMailbox(EMAIL).drafts.size).toBe(before);
    const at = new Date("2026-12-07T10:00:00Z");
    await markMessageSent(db, user.id, li.id, at);
    const l = (await db.query.leads.findFirst({ where: eq(s.leads.id, li.leadId) }))!;
    expect(l.outreachStatus).toBe("sent");
    expect(l.lastOutreachAt).toEqual(at);
    expect(l.nextTouchAt).toEqual(new Date("2026-12-10T10:00:00Z")); // default follow up 1 after 3 days
    const m = (await db.query.messages.findFirst({ where: eq(s.messages.id, li.id) }))!;
    expect(m.status).toBe("sent");
  });

  it("a feedback note changes the next draft, and the last 20 notes go into every prompt (D4, D6)", async () => {
    const { user, deps, rows } = await withLeads();
    const helio = lead(rows, "Helio Health");
    const first = (await draftLead(db, user.id, helio.id, deps))!;
    expect(first.generatedText).toMatch(/^Hi Anika/);

    const ids = await addFeedback(db, user.id, first.id, "Make it shorter and skip the greeting");
    expect(ids).toEqual([helio.id]);
    const queued = await listQueue(db, user.id);
    expect(queued.drafting.map((l) => l.id)).toEqual([helio.id]);
    expect(queued.toReview.some((r) => r.message.id === first.id)).toBe(false);

    await draftLeads(db, user.id, ids, deps);
    const next = (await db.query.messages.findFirst({
      where: and(eq(s.messages.leadId, helio.id), eq(s.messages.status, "drafted")),
    }))!;
    expect(next.id).not.toBe(first.id);
    expect(next.generatedText).not.toMatch(/^Hi /);
    expect(wordCount(next.generatedText)).toBeLessThan(wordCount(first.generatedText));
    expect(readInput<DraftWriterVars>(writerCalls().at(-1)!.user).feedbackNotes).toEqual(["Make it shorter and skip the greeting"]);

    // Only the 20 most recent notes are used.
    for (let i = 1; i <= 25; i++) {
      await db.insert(s.feedbackNotes).values({ userId: user.id, text: `note ${i}`, createdAt: new Date(Date.now() + i * 1000) });
    }
    await draftLead(db, user.id, lead(rows, "Ridgeline Learning").id, deps);
    const notes = readInput<DraftWriterVars>(writerCalls().at(-1)!.user).feedbackNotes;
    expect(notes).toHaveLength(20);
    expect(notes[0]).toBe("note 25");
    expect(notes).not.toContain("note 5");
  });

  it("rejecting a draft rejects the lead with the reason (D4, R7)", async () => {
    const { user, deps } = await withLeads();
    const msgs = await draftAll(user.id, deps);
    const m = msgs[0]!;
    await rejectDraft(db, user.id, m.id, "Too small for us");
    const l = (await db.query.leads.findFirst({ where: eq(s.leads.id, m.leadId) }))!;
    expect(l.outreachStatus).toBe("rejected");
    expect(l.rejectedReason).toBe("Too small for us");
    expect((await db.query.messages.findFirst({ where: eq(s.messages.id, m.id) }))!.status).toBe("rejected");
    await expect(rejectDraft(db, user.id, msgs[1]!.id, "  ")).rejects.toThrow(/reason/);
  });

  it("one user cannot see, approve, reject or comment on another user's drafts", async () => {
    const { user, deps } = await withLeads();
    const msgs = await draftAll(user.id, deps);
    const { user: other } = await userWithIcp(db, "other@beta.test");
    const target = msgs.find((m) => m.channel === "email")!;
    await expect(approveMessage(db, other.id, target.id, {}, deps)).rejects.toThrow("Draft not found");
    await expect(rejectDraft(db, other.id, target.id, "x")).rejects.toThrow("Draft not found");
    await expect(addFeedback(db, other.id, target.id, "x")).rejects.toThrow("Draft not found");
    await expect(markMessageSent(db, other.id, target.id)).rejects.toThrow("Draft not found");
    await expect(draftLead(db, other.id, target.leadId, deps)).rejects.toThrow("Lead not found");
    const q = await listQueue(db, other.id);
    expect(q.toReview).toHaveLength(0);
    expect(await requestDrafts(db, other.id, [target.leadId])).toEqual([]);
    expect((await db.query.messages.findFirst({ where: eq(s.messages.id, target.id) }))!.status).toBe("drafted");
  });

  it("the Google client has no way to send mail", () => {
    const api = fixtureGoogle() as unknown as Record<string, unknown>;
    expect(Object.keys(api).filter((k) => /send/i.test(k))).toEqual([]);
  });
});

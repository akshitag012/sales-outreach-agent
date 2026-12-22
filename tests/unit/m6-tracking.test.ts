import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { readInput } from "@/lib/llm";
import { fixtureLog } from "@/lib/llm/fixture";
import { fixtureMailbox, resetFixtureMailboxes, simulateReply, simulateSend } from "@/lib/google/fixture";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { fixtureCheckUrl } from "@/lib/links";
import { isAdmin, userMetrics } from "@/lib/services/admin";
import { approveMessage, draftLeadMessages, draftLeads, markMessageSent, requestDrafts, skipMessage } from "@/lib/services/drafts";
import { createRun, executeRun, type ResearchDeps } from "@/lib/services/research";
import { advanceSequences, buildDigest, markReplied, runDaily, syncGmail, usersDueForDaily } from "@/lib/services/tracking";
import { wordCount } from "@/lib/text";
import type { FollowUpWriterVars } from "@/prompts/follow-up-writer";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
});
afterEach(() => {
  delete process.env.ADMIN_EMAILS;
});

const EMAIL = "founder@acme.test";
const DAY = 86_400_000;
const T0 = new Date("2026-12-01T10:00:00Z");
const at = (days: number, hours = 0) => new Date(T0.getTime() + days * DAY + hours * 3_600_000);

/** A user with 10 researched leads, every contactable one drafted. */
async function setUp(email = EMAIL) {
  const { user, google } = await userWithIcp(db, email);
  const base: ResearchDeps = { google, checkUrl: fixtureCheckUrl };
  const run = await createRun(db, user.id);
  await executeRun(db, run.id, base);
  await draftLeads(db, user.id, await requestDrafts(db, user.id), base);
  const deps = (now: Date) => ({ ...base, now: () => now });
  const msgs = await db.select().from(s.messages).where(eq(s.messages.userId, user.id));
  const leadsOf = await db.select().from(s.leads).where(eq(s.leads.userId, user.id));
  const company = (m: (typeof msgs)[number]) => leadsOf.find((l) => l.id === m.leadId)!.company;
  const byCompany = (name: string) => msgs.find((m) => company(m) === name)!;
  return { user, google, deps, msgs, byCompany, company };
}

const leadOf = async (id: string) => (await db.query.leads.findFirst({ where: eq(s.leads.id, id) }))!;
const msgOf = async (id: string) => (await db.query.messages.findFirst({ where: eq(s.messages.id, id) }))!;
const activeFor = (leadId: string, channel?: "email" | "linkedin") =>
  db
    .select()
    .from(s.messages)
    .where(
      and(
        eq(s.messages.leadId, leadId),
        inArray(s.messages.status, ["drafted", "flagged"]),
        ...(channel ? [eq(s.messages.channel, channel)] : []),
      ),
    );

describe("M6 acceptance: tracking, follow ups and digest (T1 to T5)", () => {
  it("a Gmail draft the user sends moves the lead to Sent (T1)", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const approved = await approveMessage(db, user.id, m.id, {}, deps(T0));
    expect((await syncGmail(db, user.id, deps(at(0, 1)))).sent).toBe(0); // still a draft

    simulateSend(EMAIL, approved.gmailDraftId!, at(0, 2));
    expect(await syncGmail(db, user.id, deps(at(0, 3)))).toEqual({ sent: 1, deleted: 0, replied: 0, outOfOffice: 0 });
    const lead = await leadOf(m.leadId);
    expect(lead.outreachStatus).toBe("sent");
    expect(lead.lastOutreachAt).toEqual(at(0, 2));
    expect(lead.nextTouchAt).toEqual(at(3, 2)); // follow up 1 after the default 3 days
    expect((await msgOf(m.id)).status).toBe("sent");
    const ev = await db.select().from(s.events).where(and(eq(s.events.userId, user.id), eq(s.events.type, "message_sent_detected")));
    expect(ev).toHaveLength(1);
    // A second sync changes nothing.
    expect(await syncGmail(db, user.id, deps(at(0, 4)))).toEqual({ sent: 0, deleted: 0, replied: 0, outOfOffice: 0 });
  });

  it("with the clock advanced 3 days, follow up 1 is drafted in the same thread (T2)", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const approved = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, approved.gmailDraftId!, T0);
    await runDaily(db, user.id, deps(at(1)));
    expect(await activeFor(m.leadId, "email")).toHaveLength(0); // not due yet

    fixtureLog().length = 0;
    await runDaily(db, user.id, deps(at(3, 1)));
    const [f1] = await activeFor(m.leadId, "email");
    expect(f1).toBeDefined();
    expect(f1!.stepNumber).toBe(1);
    expect(f1!.channel).toBe("email");
    expect(f1!.subject).toBe(`Re: ${approved.subject}`);
    expect(f1!.gmailThreadId).toBe(approved.gmailThreadId);
    expect(f1!.generatedText).toContain("Following up on my note about Copperleaf Bank");
    expect(wordCount(f1!.generatedText)).toBeLessThan(EMAIL_MAX_WORDS);
    expect((await leadOf(m.leadId)).outreachStatus).toBe("drafted");
    const vars = readInput<FollowUpWriterVars>(fixtureLog().find((r) => r.step === "follow_up_writer")!.user);
    expect(vars.stepNumber).toBe(1);
    expect(vars.stepPurpose).toMatch(/social proof/i);
    expect(vars.thread).toEqual([expect.objectContaining({ stepNumber: 0, body: approved.approvedText })]);

    // Approving the follow up puts the Gmail draft in the first email's thread, as a reply.
    const a1 = await approveMessage(db, user.id, f1!.id, {}, deps(at(3, 2)));
    const d = fixtureMailbox(EMAIL).drafts.get(a1.gmailDraftId!)!;
    expect(d.threadId).toBe(approved.gmailThreadId);
    expect(d.message.subject).toBe(`Re: ${approved.subject}`);
  });

  it("a reply moves the lead to Replied and no further draft is created (T3)", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const approved = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, approved.gmailDraftId!, T0);
    await syncGmail(db, user.id, deps(at(0, 1)));
    simulateReply(EMAIL, approved.gmailThreadId!, at(1));

    const res = await runDaily(db, user.id, deps(at(3, 1)));
    expect(res.sync.replied).toBe(1);
    const lead = await leadOf(m.leadId);
    expect(lead.outreachStatus).toBe("replied");
    expect(lead.nextTouchAt).toBeNull();
    expect(await activeFor(m.leadId, "email")).toHaveLength(0);
    await runDaily(db, user.id, deps(at(10)));
    await runDaily(db, user.id, deps(at(30)));
    const all = await db.select().from(s.messages).where(eq(s.messages.leadId, m.leadId));
    expect(all.filter((x) => x.stepNumber > 0)).toEqual([]); // no follow up on any channel
    expect(all.filter((x) => x.status === "drafted" || x.status === "flagged")).toEqual([]); // the LinkedIn draft left the queue too
    expect((await db.select().from(s.events).where(eq(s.events.type, "reply_detected"))).length).toBe(1);
  });

  it("a reply that arrives while a follow up waits for approval removes that draft from the queue", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const approved = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, approved.gmailDraftId!, T0);
    await runDaily(db, user.id, deps(at(3, 1)));
    expect(await activeFor(m.leadId, "email")).toHaveLength(1);
    simulateReply(EMAIL, approved.gmailThreadId!, at(3, 5));
    await syncGmail(db, user.id, deps(at(3, 6)));
    expect((await leadOf(m.leadId)).outreachStatus).toBe("replied");
    expect(await activeFor(m.leadId, "email")).toHaveLength(0);
  });

  it("runs the full sequence: follow ups on days 3, 7 and 14 after the first email, then Closed", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    let a = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, a.gmailDraftId!, T0);
    let day = 0;
    for (const [step, due] of [[1, 3], [2, 7], [3, 14]] as const) {
      // The day before it is due, nothing is drafted.
      await runDaily(db, user.id, deps(at(due - 1, 4)));
      expect(await activeFor(m.leadId, "email")).toHaveLength(0);
      day = due;
      await runDaily(db, user.id, deps(at(day, 4)));
      const [f] = await activeFor(m.leadId, "email");
      expect(f?.stepNumber).toBe(step);
      a = await approveMessage(db, user.id, f!.id, {}, deps(at(day, 4)));
      simulateSend(EMAIL, a.gmailDraftId!, at(day, 4));
      await syncGmail(db, user.id, deps(at(day, 5)));
      expect((await leadOf(m.leadId)).currentStep).toBe(step);
    }
    await runDaily(db, user.id, deps(at(day + 6)));
    expect((await leadOf(m.leadId)).outreachStatus).toBe("sent");
    await runDaily(db, user.id, deps(at(day + 7, 4)));
    expect((await leadOf(m.leadId)).outreachStatus).toBe("closed");
    expect(await activeFor(m.leadId, "email")).toHaveLength(0);
  });

  it("counts from the first email, and leaves a day after a follow up sent late", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    let a = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, a.gmailDraftId!, T0);
    await syncGmail(db, user.id, deps(at(0, 1)));
    await runDaily(db, user.id, deps(at(3, 4)));
    const [f] = await activeFor(m.leadId, "email");
    // Follow up 1 waits in Drafts until day 8, after follow up 2's day 7.
    a = await approveMessage(db, user.id, f!.id, {}, deps(at(8)));
    simulateSend(EMAIL, a.gmailDraftId!, at(8));
    await syncGmail(db, user.id, deps(at(8, 1)));
    expect((await leadOf(m.leadId)).nextTouchAt).toEqual(at(9));
  });

  it("LinkedIn: Mark as sent, then a LinkedIn follow up under 300 characters; Mark as replied stops it (T4)", async () => {
    const { user, deps, byCompany } = await setUp();
    const li = byCompany("Helio Health");
    expect(li.channel).toBe("linkedin");
    await approveMessage(db, user.id, li.id, {}, deps(T0));
    await markMessageSent(db, user.id, li.id, T0);
    await runDaily(db, user.id, deps(at(3, 1)));
    const [f] = await activeFor(li.leadId);
    expect(f!.channel).toBe("linkedin");
    expect(f!.generatedText.length).toBeLessThan(LINKEDIN_MAX_CHARS);

    const other = byCompany("Ridgeline Learning");
    await approveMessage(db, user.id, other.id, {}, deps(T0));
    await markMessageSent(db, user.id, other.id, T0);
    expect(await markReplied(db, user.id, other.leadId, at(1), "manual")).toBe(true);
    await runDaily(db, user.id, deps(at(5)));
    expect((await leadOf(other.leadId)).outreachStatus).toBe("replied");
    expect(await activeFor(other.leadId)).toHaveLength(0);
  });

  it("a deleted Gmail draft puts the lead back with a note", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const a = await approveMessage(db, user.id, m.id, {}, deps(T0));
    fixtureMailbox(EMAIL).drafts.delete(a.gmailDraftId!);
    expect((await syncGmail(db, user.id, deps(at(1)))).deleted).toBe(1);
    const lead = await leadOf(m.leadId);
    expect(lead.outreachStatus).toBe("not_contacted");
    expect(lead.draftError).toMatch(/deleted/);
    expect((await msgOf(m.id)).status).toBe("superseded");
  });

  it("the home page digest shows the correct three counts (T5) and nothing is emailed", async () => {
    const { user, deps, msgs, byCompany, company } = await setUp();
    const emails = msgs.filter((m) => m.channel === "email");
    const copper = byCompany("Copperleaf Bank");
    const second = emails.find((m) => m.id !== copper.id)!;
    for (const m of [copper, second]) {
      const a = await approveMessage(db, user.id, m.id, {}, deps(T0));
      simulateSend(EMAIL, a.gmailDraftId!, T0);
    }
    const secondApproved = await msgOf(second.id);
    simulateReply(EMAIL, secondApproved.gmailThreadId!, at(1));
    // Another user's activity never shows up.
    await setUp("other@beta.test");

    const res = await runDaily(db, user.id, deps(at(3, 1)));
    // First drafts not approved, plus Copperleaf follow up 1, less the LinkedIn draft of the lead who replied.
    const awaiting = msgs.length - 2 + 1 - 1;
    expect(res.digest.awaitingApproval).toHaveLength(awaiting);
    expect(res.digest.followUpsDue).toEqual([{ company: "Copperleaf Bank", stepNumber: 1 }]);
    expect(res.digest.replies).toEqual([{ company: company(second), at: at(1).toISOString() }]);
    // Not opted in, so nothing is emailed.
    expect(res.emailed).toEqual({ sent: false, skipped: "not opted in" });
    expect(Object.keys(res).sort()).toEqual(["closed", "digest", "emailed", "followUpsDrafted", "sync"]);

    // The next day, yesterday's reply is no longer counted.
    const next = await buildDigest(db, user.id, at(4, 2));
    expect(next.replies).toHaveLength(0);
    expect((await db.query.users.findFirst({ where: eq(s.users.id, user.id) }))!.lastDailyAt).toEqual(at(3, 1));
  });

  it("schedules the daily job at 9 AM in each user's time zone, once a day", async () => {
    const { user } = await userWithIcp(db, EMAIL);
    await db.update(s.users).set({ timeZone: "Asia/Kolkata" }).where(eq(s.users.id, user.id));
    const nineIst = new Date("2026-12-08T03:30:00Z");
    expect(await usersDueForDaily(db, nineIst)).toEqual([user.id]);
    expect(await usersDueForDaily(db, new Date("2026-12-08T04:30:00Z"))).toEqual([]);
    await db.update(s.users).set({ lastDailyAt: new Date("2026-12-08T03:31:00Z") }).where(eq(s.users.id, user.id));
    expect(await usersDueForDaily(db, new Date("2026-12-08T03:59:00Z"))).toEqual([]);
    expect(await usersDueForDaily(db, new Date("2026-12-09T03:30:00Z"))).toEqual([user.id]);
  });

  it("does not move leads whose follow up is not due, and closes nothing early", async () => {
    const { user, deps, byCompany } = await setUp();
    const m = byCompany("Copperleaf Bank");
    const a = await approveMessage(db, user.id, m.id, {}, deps(T0));
    simulateSend(EMAIL, a.gmailDraftId!, T0);
    await syncGmail(db, user.id, deps(at(0, 1)));
    const r = await advanceSequences(db, user.id, at(2, 23));
    expect(r).toEqual({ followUps: [], closed: [] });
  });

  it("admin metrics: only ADMIN_EMAILS, with approvals, edits, rejections, replies and cost", async () => {
    process.env.ADMIN_EMAILS = "boss@acme.test, Ops@Acme.test";
    expect(isAdmin("ops@acme.test")).toBe(true);
    expect(isAdmin(EMAIL)).toBe(false);
    expect(isAdmin(null)).toBe(false);
    const { user, deps, byCompany } = await setUp();
    const copper = byCompany("Copperleaf Bank");
    await approveMessage(db, user.id, copper.id, {}, deps(T0));
    const li = byCompany("Helio Health");
    await approveMessage(db, user.id, li.id, { body: `${li.generatedText} Thanks.` }, deps(T0));
    await markMessageSent(db, user.id, li.id, T0);
    await markReplied(db, user.id, li.leadId, at(1), "manual");
    const metrics = (await userMetrics(db, user.id))!;
    expect(metrics.approved).toBe(2);
    expect(metrics.approvedWithoutEdits).toBe(1);
    expect(metrics.shareApprovedWithoutEdits).toBe(0.5);
    expect(metrics.leadsContacted).toBe(1);
    expect(metrics.replies).toBe(1);
    expect(metrics.repliesPerSent).toBe(1);
    expect(metrics.leads).toBe(10);
    expect(metrics.costPerLead).toBeGreaterThan(0);
    expect(metrics.costPerApprovedDraft).toBeGreaterThan(0);
    expect(metrics.minutesToFirstApproval).not.toBeNull();
  });
});

describe("Either or both channels", () => {
  it("a lead with email and LinkedIn: skip one, approve the other, and follow ups use only the channel sent", async () => {
    const { user, deps, msgs } = await setUp();
    const copperLead = msgs.find((m) => m.channel === "linkedin" && msgs.some((x) => x.leadId === m.leadId && x.channel === "email"))!.leadId;
    const email = msgs.find((m) => m.leadId === copperLead && m.channel === "email")!;
    const li = msgs.find((m) => m.leadId === copperLead && m.channel === "linkedin")!;

    await skipMessage(db, user.id, li.id);
    expect((await msgOf(li.id)).status).toBe("rejected");
    expect((await leadOf(copperLead)).outreachStatus).toBe("drafted"); // the lead is not rejected
    // A skipped channel is not drafted again.
    expect(await draftLeadMessages(db, user.id, copperLead, deps(T0))).toEqual([]);

    const a = await approveMessage(db, user.id, email.id, {}, deps(T0));
    simulateSend(EMAIL, a.gmailDraftId!, T0);
    await runDaily(db, user.id, deps(at(3, 1)));
    const active = await activeFor(copperLead);
    expect(active.map((m) => [m.channel, m.stepNumber])).toEqual([["email", 1]]);
  });

  it("both channels approved and sent: follow ups are drafted on both", async () => {
    const { user, deps, msgs } = await setUp();
    const both = msgs.find((m) => m.channel === "linkedin" && msgs.some((x) => x.leadId === m.leadId && x.channel === "email"))!.leadId;
    const email = msgs.find((m) => m.leadId === both && m.channel === "email")!;
    const li = msgs.find((m) => m.leadId === both && m.channel === "linkedin")!;
    const a = await approveMessage(db, user.id, email.id, {}, deps(T0));
    expect((await leadOf(both)).outreachStatus).toBe("approved");
    simulateSend(EMAIL, a.gmailDraftId!, T0);
    await syncGmail(db, user.id, deps(at(0, 1)));
    expect((await leadOf(both)).outreachStatus).toBe("sent");
    // Approving the LinkedIn message after the email went out keeps the lead at Sent.
    await approveMessage(db, user.id, li.id, {}, deps(at(0, 2)));
    expect((await leadOf(both)).outreachStatus).toBe("sent");
    await markMessageSent(db, user.id, li.id, at(0, 2));
    await runDaily(db, user.id, deps(at(3, 3)));
    const active = await activeFor(both);
    expect(active.map((m) => m.channel).sort()).toEqual(["email", "linkedin"]);
    expect(active.every((m) => m.stepNumber === 1)).toBe(true);
    expect(active.find((m) => m.channel === "email")!.gmailThreadId).toBe(a.gmailThreadId);
  });
});

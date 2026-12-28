import { and, eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { fixtureGoogle, resetFixtureMailboxes } from "@/lib/google/fixture";
import { fixtureLog, setFixtureHandler } from "@/lib/llm/fixture";
import { liveCheckUrl, liveEmailOnPage, printsEmail } from "@/lib/links";
import { approveMessage, draftLeadMessages, listQueue, markMessageSent, rejectDraft, requestDrafts, restoreSkipped, skipMessage } from "@/lib/services/drafts";
import { markGoodFit, markNotAFit } from "@/lib/services/lead-decision";
import { checkFound, findLeadEmail, LOOKUPS_PER_DAY, setLeadEmail } from "@/lib/services/lead-email";
import { buildRunContext } from "@/lib/services/research";
import { advanceSequences, buildDigest, syncGmail } from "@/lib/services/tracking";
import { userView } from "@/lib/services/user-view";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
  fixtureLog().length = 0;
  setFixtureHandler("email_lookup", undefined);
});
afterEach(() => vi.unstubAllGlobals());

type LeadInput = Partial<typeof s.leads.$inferInsert>;
async function lead(userId: string, company: string, extra: LeadInput = {}) {
  const domain = `${company.toLowerCase().replace(/\W+/g, "-")}.test`;
  const [l] = await db
    .insert(s.leads)
    .values({ userId, company, domain, stakeholderName: "Nisha Varghese", linkedinUrl: "https://www.linkedin.com/in/n", reason: `${company} is hiring 300 people.`, ...extra })
    .returning();
  return l!;
}
const get = async (id: string) => (await db.query.leads.findFirst({ where: eq(s.leads.id, id) }))!;
const message = (userId: string, leadId: string, v: Partial<typeof s.messages.$inferInsert>) =>
  db.insert(s.messages).values({ userId, leadId, channel: "linkedin", generatedText: "Hi", ...v });
const onPage = async () => true;

describe("Every lead on one page", () => {
  it("shows leads of every status with counts, and only this user's", async () => {
    const user = await createUser(db, "a@acme.test");
    const other = await createUser(db, "b@acme.test");
    await lead(other.id, "Not Mine");
    await lead(user.id, "Fresh");
    await lead(user.id, "Liked", { fitFeedback: "good", outreachStatus: "drafted" });
    await lead(user.id, "Turned Down", { outreachStatus: "rejected", rejectedReason: "Too small" });
    const sent = await lead(user.id, "Written To", { outreachStatus: "sent", fitFeedback: "good", lastOutreachAt: new Date("2026-12-24T08:00:00Z") });
    await message(user.id, sent.id, { status: "sent", sentAt: new Date("2026-12-24T08:00:00Z") });
    await lead(user.id, "Answered", { outreachStatus: "replied" });

    const v = await userView(db, user.id, { now: new Date("2026-12-28T08:00:00Z") });
    expect(v.rows.map((r) => r.lead.company).sort()).toEqual(["Answered", "Fresh", "Liked", "Turned Down", "Written To"]);
    expect(v.counts).toEqual({ all: 5, todo: 1, good: 2, bad: 1, contacted: 2 });
    const by = Object.fromEntries(v.rows.map((r) => [r.lead.company, r]));
    expect(by["Fresh"]).toMatchObject({ state: "not_drafted", status: "No drafts yet" });
    expect(by["Turned Down"]).toMatchObject({ state: "idle", status: null, lists: ["all", "bad"] });
    expect(by["Written To"]).toMatchObject({ state: "idle", status: "Sent 24 Dec", lists: ["all", "good", "contacted"] });
    expect(by["Written To"]!.sent).toHaveLength(1);
    expect(by["Answered"]!.status).toBe("Replied");
  });

  it("counts every lead even when the page loads only the newest", async () => {
    const user = await createUser(db, "a@acme.test");
    const old = async (i: number, extra: LeadInput) => lead(user.id, `Company ${i}`, { createdAt: new Date(Date.UTC(2026, 11, 20 + i)), ...extra });
    const waiting = await old(0, { outreachStatus: "drafted", fitFeedback: "good" });
    await message(user.id, waiting.id, { status: "drafted" });
    for (let i = 1; i < 4; i++) await old(i, { outreachStatus: "sent", fitFeedback: "good" });
    const v = await userView(db, user.id, { limit: 2 });
    // The oldest lead still has a draft to review, so it is there whatever its age.
    expect(v.rows.map((r) => r.lead.company)).toEqual(["Company 3", "Company 2", "Company 0"]);
    expect(v.counts).toMatchObject({ all: 4, todo: 1, good: 4 });
  });

  it("keeps a lead under To do until nothing waits for the user", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Liked", { outreachStatus: "drafted", fitFeedback: "good" });
    await message(user.id, l.id, { status: "drafted" });
    const todo = async () => (await userView(db, user.id, { now: new Date("2026-12-28T08:00:00Z") })).counts.todo;
    expect(await todo()).toBe(1);
    // Approved for LinkedIn: the user still has to send it.
    await db.update(s.messages).set({ status: "approved" });
    await db.update(s.leads).set({ outreachStatus: "approved" });
    expect(await todo()).toBe(1);
    await db.update(s.messages).set({ status: "sent", sentAt: new Date("2026-12-28T07:00:00Z") });
    await db.update(s.leads).set({ outreachStatus: "sent", lastOutreachAt: new Date("2026-12-28T07:00:00Z") });
    expect(await todo()).toBe(0);
    // A follow up to review brings it back, unless the person is away.
    await message(user.id, l.id, { status: "drafted", stepNumber: 1 });
    expect(await todo()).toBe(1);
    await db.update(s.leads).set({ oooUntil: "2027-01-05" });
    expect(await todo()).toBe(0);
  });

  it("shows a failed draft next to the messages that are there, and the date of the last send", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "approved", draftError: "Drafting failed: no answer" });
    await message(user.id, l.id, { status: "approved" });
    const row = async () => (await userView(db, user.id)).rows[0]!;
    expect(await row()).toMatchObject({ state: "approved", status: "Draft failed", lists: ["all", "todo"] });
    expect((await row()).messages).toHaveLength(1);
    await db.update(s.leads).set({ draftError: null, outreachStatus: "sent", lastOutreachAt: new Date("2026-12-10T08:00:00Z") });
    await db.update(s.messages).set({ status: "sent", sentAt: new Date("2026-12-07T08:00:00Z") });
    expect((await row()).status).toBe("Sent 10 Dec");
  });

  it("keeps a lead that is out of office on the page and says until when", async () => {
    const user = await createUser(db, "a@acme.test");
    await lead(user.id, "Away Co", { outreachStatus: "sent", oooUntil: "2027-01-05" });
    const v = await userView(db, user.id, { now: new Date("2026-12-28T08:00:00Z") });
    expect(v.rows[0]!.status).toBe("Away until 5 Jan");
  });
});

describe("Changing a verdict", () => {
  it("a lead turned down by mistake comes back with its drafts, and its reason no longer steers research", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software");
    await draftLeadMessages(db, user.id, l.id, { google });
    await markNotAFit(db, user.id, l.id, "Too small");
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ messages: [], lists: ["all", "bad"] });

    await markGoodFit(db, user.id, l.id, "Right size after all");
    expect(await get(l.id)).toMatchObject({ outreachStatus: "drafted", fitFeedback: "good", fitNote: "Right size after all", rejectedReason: null });
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ state: "ready", status: "Draft to review" });
    const ctx = await buildRunContext(db, user.id, { google: fixtureGoogle(), checkUrl: async () => true });
    expect(ctx.rejectionReasons).toEqual([]);
    expect(ctx.likedLeads).toEqual(["Halden Software: Right size after all"]);
  });

  it("a lead turned down on the Drafts page can be drafted again once it is back", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software");
    const [m] = await draftLeadMessages(db, user.id, l.id, { google });
    await rejectDraft(db, user.id, m!.id, "Wrong person");
    await markGoodFit(db, user.id, l.id, "");
    expect((await get(l.id)).outreachStatus).toBe("not_contacted");
    expect(await draftLeadMessages(db, user.id, l.id, { google })).toHaveLength(1);
  });

  it("a lead already written to goes back to waiting for its follow up", async () => {
    const user = await createUser(db, "a@acme.test");
    const at = new Date("2026-12-22T08:00:00Z");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "sent", lastOutreachAt: at, nextTouchAt: new Date("2026-12-26T08:00:00Z") });
    await message(user.id, l.id, { status: "sent", sentAt: at });
    // The other channel's first draft was never used. It does not make this a lead with drafts again.
    await message(user.id, l.id, { channel: "email", status: "drafted" });
    await markNotAFit(db, user.id, l.id, "Too big");
    expect((await get(l.id)).nextTouchAt).toBeNull();
    await markGoodFit(db, user.id, l.id, "");
    const back = await get(l.id);
    expect(back.outreachStatus).toBe("sent");
    expect(back.nextTouchAt!.getTime()).toBeGreaterThan(at.getTime());
  });

  it("stays turned down when the user deletes its Gmail draft, and its drafts are not up for review", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { email: "nisha@halden-software.test" });
    const drafts = await draftLeadMessages(db, user.id, l.id, { google });
    const email = await approveMessage(db, user.id, drafts.find((m) => m.channel === "email")!.id, {}, { google });
    await markNotAFit(db, user.id, l.id, "Too small");
    expect((await buildDigest(db, user.id)).awaitingApproval).toEqual([]);
    expect((await listQueue(db, user.id)).toReview).toEqual([]);

    vi.spyOn(google, "getDraft").mockResolvedValue(null as never);
    vi.spyOn(google, "getThread").mockResolvedValue([]);
    expect((await syncGmail(db, user.id, { google })).deleted).toBe(1);
    expect(await get(l.id)).toMatchObject({ outreachStatus: "rejected", draftError: null });
    expect((await db.query.messages.findFirst({ where: eq(s.messages.id, email.id) }))!.status).toBe("superseded");
  });

  it("a follow up turned down on the Drafts page is written again once the lead is back", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software");
    const at = new Date("2026-12-01T08:00:00Z");
    const [first] = await draftLeadMessages(db, user.id, l.id, { google });
    await approveMessage(db, user.id, first!.id, {}, { google });
    await markMessageSent(db, user.id, first!.id, at);
    const later = new Date("2026-12-20T08:00:00Z");
    await advanceSequences(db, user.id, later);
    const [followUp] = await draftLeadMessages(db, user.id, l.id, { google });
    expect(followUp!.stepNumber).toBe(1);
    await rejectDraft(db, user.id, followUp!.id, "Bad timing");
    await markGoodFit(db, user.id, l.id, "", later);
    expect((await get(l.id)).outreachStatus).toBe("sent");
    await advanceSequences(db, user.id, new Date("2027-01-20T08:00:00Z"));
    expect(await draftLeadMessages(db, user.id, l.id, { google })).toMatchObject([{ stepNumber: 1, status: "drafted" }]);
  });

  it("counts a follow up sent from Gmail after the lead was turned down", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "rejected", currentStep: 0, lastOutreachAt: new Date("2026-12-01T08:00:00Z") });
    await message(user.id, l.id, { status: "sent", sentAt: new Date("2026-12-01T08:00:00Z") });
    await message(user.id, l.id, { status: "sent", stepNumber: 1, sentAt: new Date("2026-12-05T08:00:00Z") });
    await markGoodFit(db, user.id, l.id, "");
    expect(await get(l.id)).toMatchObject({ outreachStatus: "sent", currentStep: 1, lastOutreachAt: new Date("2026-12-05T08:00:00Z") });
  });

  it("a lead that replied keeps that status whatever the verdict", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "replied" });
    await expect(markNotAFit(db, user.id, l.id, " ")).rejects.toThrow(/reason/);
    await markNotAFit(db, user.id, l.id, "Not buying this year");
    expect(await get(l.id)).toMatchObject({ outreachStatus: "replied", fitFeedback: "bad", rejectedReason: "Not buying this year" });
  });
});

describe("An email for a lead that has none", () => {
  const results = [
    { url: "https://halden-software.test/team" },
    { url: "https://rocketreach.co/nisha" },
    { url: "https://www.linkedin.com/in/nisha" },
    { url: "https://news.test/event" },
  ];
  const who = { name: "Nisha Varghese", domain: "halden-software.test" };
  const check = (email: string | null, sourceUrl: string | null, kind: "person" | "shared" = "person", printed = onPage) =>
    checkFound({ email, sourceUrl, kind }, results, who, printed);

  it("accepts only an address printed on a page the search returned, at this company", async () => {
    expect(await check("Nisha@halden-software.test", results[0]!.url)).toEqual({ email: "nisha@halden-software.test", source: results[0]!.url, shared: false });
    expect(await check("nisha@halden-software.test", results[0]!.url, "person", async () => false)).toBeNull();
    expect(await check("nisha@halden-software.test", "https://halden-software.test/made-up")).toBeNull();
    expect(await check("nisha@halden-software.test", results[1]!.url)).toBeNull();
    expect(await check("nisha@halden-software.test", results[2]!.url)).toBeNull();
    expect(await check("nisha@another-company.test", results[3]!.url)).toBeNull();
    expect(await check("n***@halden-software.test, x", results[0]!.url)).toBeNull();
    expect(await check(null, null)).toBeNull();
    // The site refuses the app, but the search engine's extract of the page prints the address.
    const blocked = [{ url: results[0]!.url, excerpt: "Nisha Varghese, nisha@halden-software.test" }];
    const refused = async () => false;
    expect(await checkFound({ email: "nisha@halden-software.test", sourceUrl: results[0]!.url, kind: "person" }, blocked, who, refused)).toMatchObject({ shared: false });
    expect(await checkFound({ email: "nv@halden-software.test", sourceUrl: results[0]!.url, kind: "person" }, blocked, who, refused)).toBeNull();
  });

  it("calls an address shared when it does not carry the person's name, whatever the model said", async () => {
    expect((await check("hr@halden-software.test", results[0]!.url))!.shared).toBe(true);
    expect((await check("nisha@halden-software.test", results[0]!.url, "shared"))!.shared).toBe(true);
  });

  it("matches the whole address on the page", () => {
    expect(printsEmail('<a href="mailto:HR@x.in">Write to us</a>', "hr@x.in")).toBe(true);
    expect(printsEmail("Write to hr&#64;x.in.", "hr@x.in")).toBe(true);
    // "hr@x.in" the way Cloudflare hides it from bots.
    const hidden = [0x2a, ...[..."hr@x.in"].map((c) => c.charCodeAt(0) ^ 0x2a)].map((b) => b.toString(16).padStart(2, "0")).join("");
    expect(printsEmail(`<a class="__cf_email__" data-cfemail="${hidden}">[email&#160;protected]</a>`, "hr@x.in")).toBe(true);
    expect(printsEmail(`<a href="/cdn-cgi/l/email-protection#${hidden}">Write to us</a>`, "hr@x.in")).toBe(true);
    expect(printsEmail("chr@x.in and hr@x.info and hr@x.in.org", "hr@x.in")).toBe(false);
  });

  it("checks every redirect before following it, so LinkedIn and private hosts are never requested", async () => {
    const moved: Record<string, string> = {
      "https://a.test/team/n": "https://www.linkedin.com/in/n",
      "https://a.test/inside": "http://169.254.169.254/latest",
      "https://a.test/old": "/team",
      "https://a.test/loop": "/loop",
    };
    const asked: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      asked.push(url);
      if (moved[url]) return new Response(null, { status: 302, headers: { location: moved[url] } });
      return new Response("Write to n@a.test", { headers: { "content-type": "text/html" } });
    });
    expect(await liveEmailOnPage("https://a.test/team/n", "n@a.test")).toBe(false);
    expect(await liveCheckUrl("https://a.test/inside")).toBe(false);
    expect(asked).toEqual(["https://a.test/team/n", "https://a.test/inside"]);
    expect(await liveEmailOnPage("https://a.test/old", "n@a.test")).toBe(true);
    expect(await liveCheckUrl("https://a.test/old")).toBe(true);
    expect(await liveCheckUrl("https://a.test/loop")).toBe(false);
    for (const url of ["https://www.linkedin.com/in/n", "http://localhost/x", "http://10.0.0.1/x", "file:///etc/hosts", "not a url"]) expect(await liveCheckUrl(url)).toBe(false);
    expect(asked.some((u) => /linkedin|169\.254|localhost|10\.0/.test(u))).toBe(false);
  });

  it("finds an address without saving it, and stops at the daily limit", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software");
    const found = await findLeadEmail(db, user.id, l.id, { emailOnPage: onPage });
    expect(found).toEqual({ email: "nisha.varghese@halden-software.test", source: "https://halden-software.test/team", shared: false });
    expect((await get(l.id)).email).toBeNull();
    for (let i = 1; i < LOOKUPS_PER_DAY; i++) await findLeadEmail(db, user.id, l.id, { emailOnPage: onPage });
    await expect(findLeadEmail(db, user.id, l.id, { emailOnPage: onPage })).rejects.toThrow(/10 emails a day/);
    // Calls that cost nothing, as in an outage at the model provider, do not use up the day.
    await db.update(s.llmCalls).set({ costUsd: 0 }).where(eq(s.llmCalls.userId, user.id));
    expect(await findLeadEmail(db, user.id, l.id, { emailOnPage: onPage })).not.toBeNull();
  });

  it("saves the chosen address with its source and asks for the missing email draft", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software");
    await draftLeadMessages(db, user.id, l.id, { google });
    const url = "https://halden-software.test/team";
    expect(await setLeadEmail(db, user.id, l.id, { email: " Nisha@Halden-Software.test ", source: url })).toEqual([l.id]);
    expect(await get(l.id)).toMatchObject({ email: "nisha@halden-software.test", emailSource: url });
    expect(await db.query.evidence.findFirst({ where: and(eq(s.evidence.leadId, l.id), eq(s.evidence.kind, "email")) })).toMatchObject({ url });
    // The LinkedIn draft is still there to review while the email is being written, so the page keeps refreshing.
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ state: "ready", drafting: true });
    const [draft] = await draftLeadMessages(db, user.id, l.id, { google });
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ state: "ready", status: "Drafts to review", drafting: false });
    expect(draft).toMatchObject({ channel: "email", toEmail: "nisha@halden-software.test" });

    // A corrected address moves the waiting draft too, and does not ask for a second one.
    expect(await setLeadEmail(db, user.id, l.id, { email: "nv@halden-software.test" })).toEqual([]);
    expect((await get(l.id)).emailSource).toBe("user");
    expect((await db.query.messages.findFirst({ where: eq(s.messages.id, draft!.id) }))!.toEmail).toBe("nv@halden-software.test");
    await expect(setLeadEmail(db, user.id, l.id, { email: "not an email" })).rejects.toThrow(/email address/);
  });

  it("asks for no email once the lead is at a follow up on LinkedIn", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "drafted" });
    await message(user.id, l.id, { status: "sent", sentAt: new Date("2026-12-01T08:00:00Z") });
    await message(user.id, l.id, { status: "drafted", stepNumber: 1 });
    expect(await setLeadEmail(db, user.id, l.id, { email: "nisha@halden-software.test" })).toEqual([]);
    expect(await get(l.id)).toMatchObject({ email: "nisha@halden-software.test", draftRequestedAt: null });
  });

  it("addresses the draft to the address the lead has when it is stored", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { email: "wrong@halden-software.test", linkedinUrl: null });
    await requestDrafts(db, user.id, [l.id]);
    // The user corrects the address while the draft is being written.
    setFixtureHandler("draft_writer", async () => {
      await db.update(s.leads).set({ email: "right@halden-software.test" }).where(eq(s.leads.id, l.id));
      return { json: { subject: "Hello", body: "Hi Nisha, saw that Halden Software is hiring 300 people. Would a short call help?" } };
    });
    const [draft] = await draftLeadMessages(db, user.id, l.id, { google });
    setFixtureHandler("draft_writer", undefined);
    expect(draft!.toEmail).toBe("right@halden-software.test");
  });
});

describe("Choosing not to send on a channel", () => {
  it("can be undone until the lead has been written to", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software");
    const [m] = await draftLeadMessages(db, user.id, l.id, { google });
    await skipMessage(db, user.id, m!.id);
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ messages: [], skipped: ["linkedin"], status: "No drafts left" });
    expect(await restoreSkipped(db, user.id, l.id, "linkedin")).toMatchObject({ id: m!.id, status: "drafted" });
    expect((await userView(db, user.id)).rows[0]).toMatchObject({ state: "ready", skipped: [] });
    expect(await restoreSkipped(db, user.id, l.id, "linkedin")).toBeNull();
  });

  it("an email skipped for its address comes back when the user gives another one", async () => {
    const { user, google } = await userWithIcp(db);
    const l = await lead(user.id, "Halden Software", { email: "wrong@halden-software.test" });
    const email = (await draftLeadMessages(db, user.id, l.id, { google })).find((m) => m.channel === "email")!;
    await skipMessage(db, user.id, email.id);
    expect(await setLeadEmail(db, user.id, l.id, { email: "right@halden-software.test" })).toEqual([]);
    expect(await db.query.messages.findFirst({ where: eq(s.messages.id, email.id) })).toMatchObject({ status: "drafted", toEmail: "right@halden-software.test" });
  });

  it("at a follow up, moves the lead on to the next one", async () => {
    const user = await createUser(db, "a@acme.test");
    const l = await lead(user.id, "Halden Software", { outreachStatus: "drafted", currentStep: 0 });
    await message(user.id, l.id, { status: "sent", sentAt: new Date("2026-12-01T08:00:00Z") });
    await message(user.id, l.id, { status: "drafted", stepNumber: 1 });
    const followUp = (await db.query.messages.findFirst({ where: and(eq(s.messages.leadId, l.id), eq(s.messages.stepNumber, 1)) }))!;
    await skipMessage(db, user.id, followUp.id, new Date("2026-12-05T08:00:00Z"));
    const now = await get(l.id);
    expect(now).toMatchObject({ outreachStatus: "sent", currentStep: 1 });
    expect(now.nextTouchAt!.getTime()).toBeGreaterThan(new Date("2026-12-05T08:00:00Z").getTime());
  });
});

describe("Another user's lead", () => {
  it("cannot be judged, searched or given an email", async () => {
    const a = await createUser(db, "a@acme.test");
    const b = await createUser(db, "b@acme.test");
    const l = await lead(a.id, "Halden Software", { outreachStatus: "rejected" });
    await expect(markGoodFit(db, b.id, l.id, "")).rejects.toThrow(/not found/);
    await expect(markNotAFit(db, b.id, l.id, "x")).rejects.toThrow(/not found/);
    await expect(findLeadEmail(db, b.id, l.id, { emailOnPage: onPage })).rejects.toThrow(/not found/);
    await expect(setLeadEmail(db, b.id, l.id, { email: "x@y.test" })).rejects.toThrow(/not found/);
    await expect(restoreSkipped(db, b.id, l.id, "linkedin")).rejects.toThrow(/not found/);
    expect(await get(l.id)).toMatchObject({ outreachStatus: "rejected", email: null, fitFeedback: null });
  });
});

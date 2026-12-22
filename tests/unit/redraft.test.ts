import { and, eq, inArray } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes, simulateSend } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { setFixtureHandler } from "@/lib/llm/fixture";
import { addFeedback, approveMessage, draftLeads, listQueue, rejectDraft, requestDrafts } from "@/lib/services/drafts";
import { createRun, executeRun, type ResearchDeps } from "@/lib/services/research";
import { runDaily } from "@/lib/services/tracking";
import { testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => setFixtureHandler("draft_writer", undefined));

const EMAIL = "founder@acme.test";

/** Copperleaf Bank has an email and a LinkedIn draft. */
async function setUp() {
  const { user, google } = await userWithIcp(db, EMAIL);
  const deps: ResearchDeps = { google, checkUrl: fixtureCheckUrl };
  const run = await createRun(db, user.id);
  await executeRun(db, run.id, deps);
  await draftLeads(db, user.id, await requestDrafts(db, user.id), deps);
  const lead = (await db.query.leads.findFirst({ where: and(eq(s.leads.userId, user.id), eq(s.leads.company, "Copperleaf Bank")) }))!;
  const active = () =>
    db.select().from(s.messages).where(and(eq(s.messages.leadId, lead.id), inArray(s.messages.status, ["drafted", "flagged"])));
  const redrafting = async () => (await listQueue(db, user.id)).redrafting;
  const getLead = async () => (await db.query.leads.findFirst({ where: eq(s.leads.id, lead.id) }))!;
  return { user, deps, lead, active, redrafting, getLead };
}

describe("Redraft with feedback keeps the channel on the page", () => {
  it("lists the old draft as redrafting until the new one is stored", async () => {
    const { user, deps, active, redrafting } = await setUp();
    expect(await redrafting()).toEqual([]);
    const email = (await active()).find((m) => m.channel === "email")!;
    const ids = await addFeedback(db, user.id, email.id, "Skip the greeting");
    expect((await redrafting()).map((r) => r.message.id)).toEqual([email.id]);
    await draftLeads(db, user.id, ids, deps);
    expect(await redrafting()).toEqual([]);
    expect((await active()).map((m) => m.channel).sort()).toEqual(["email", "linkedin"]);
  });

  it("still lists it, with the error, when the redraft fails", async () => {
    const { user, deps, active, redrafting } = await setUp();
    const email = (await active()).find((m) => m.channel === "email")!;
    const ids = await addFeedback(db, user.id, email.id, "Shorter");
    setFixtureHandler("draft_writer", () => ({ text: "not json" }));
    await draftLeads(db, user.id, ids, deps);
    const [r] = await redrafting();
    expect(r!.message.id).toBe(email.id);
    expect(r!.lead.draftRequestedAt).toBeNull();
    expect(r!.lead.draftError).toMatch(/Drafting failed/);
  });

  it("feedback on the second channel while the first is being written keeps its request", async () => {
    const { user, deps, active, redrafting, getLead } = await setUp();
    const msgs = await active();
    const email = msgs.find((m) => m.channel === "email")!;
    const linkedin = msgs.find((m) => m.channel === "linkedin")!;
    const ids = await addFeedback(db, user.id, email.id, "Shorter", new Date("2026-12-21T10:00:00Z"));
    let asked = false;
    setFixtureHandler("draft_writer", async () => {
      if (!asked) {
        asked = true;
        await addFeedback(db, user.id, linkedin.id, "Shorter", new Date("2026-12-21T10:00:05Z"));
      }
      return { json: { subject: "Copperleaf Bank", body: "Copperleaf Bank won an award. Open to a call?" } };
    });
    await draftLeads(db, user.id, ids, deps);
    expect((await getLead()).draftRequestedAt).toEqual(new Date("2026-12-21T10:00:05Z"));
    expect((await redrafting()).map((r) => r.message.channel)).toEqual(["linkedin"]);
    await draftLeads(db, user.id, ids, deps);
    expect(await redrafting()).toEqual([]);
    expect((await active()).map((m) => m.channel).sort()).toEqual(["email", "linkedin"]);
  });

  it("a lead rejected while its draft is being written stays rejected, with no new draft", async () => {
    const { user, deps, active, getLead } = await setUp();
    const email = (await active()).find((m) => m.channel === "email")!;
    const ids = await addFeedback(db, user.id, email.id, "Shorter");
    setFixtureHandler("draft_writer", async () => {
      await rejectDraft(db, user.id, email.id, "Not our sector");
      return { json: { subject: "Copperleaf Bank", body: "Copperleaf Bank won an award. Open to a call?" } };
    });
    await draftLeads(db, user.id, ids, deps);
    expect((await getLead()).outreachStatus).toBe("rejected");
    expect(await active()).toEqual([]);
  });

  it("feedback on a follow up writes a new follow up", async () => {
    const { user, deps, lead, active, redrafting } = await setUp();
    const day = (n: number) => ({ ...deps, now: () => new Date(Date.parse("2026-12-01T10:00:00Z") + n * 86_400_000) });
    for (const m of await active()) {
      if (m.channel === "email") {
        const a = await approveMessage(db, user.id, m.id, {}, day(0));
        simulateSend(EMAIL, a.gmailDraftId!, day(0).now());
      }
    }
    await db.update(s.messages).set({ status: "rejected" }).where(and(eq(s.messages.leadId, lead.id), eq(s.messages.channel, "linkedin")));
    await runDaily(db, user.id, day(3.1));
    const [first] = await active();
    expect(first!.stepNumber).toBe(1);
    const ids = await addFeedback(db, user.id, first!.id, "Shorter");
    expect((await redrafting()).map((r) => r.message.id)).toEqual([first!.id]);
    await draftLeads(db, user.id, ids, day(3.2));
    const now = await active();
    expect(now.map((m) => [m.channel, m.stepNumber])).toEqual([["email", 1]]);
    expect(now[0]!.id).not.toBe(first!.id);
  });
});

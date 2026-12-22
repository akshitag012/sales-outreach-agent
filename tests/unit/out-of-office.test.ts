import { and, eq, inArray } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { resetFixtureMailboxes, simulateAutoReply, simulateReply, simulateSend } from "@/lib/google/fixture";
import { fixtureCheckUrl } from "@/lib/links";
import { approveMessage, draftLeads, listQueue, requestDrafts } from "@/lib/services/drafts";
import { createRun, executeRun, type ResearchDeps } from "@/lib/services/research";
import { buildDigest, runDaily, setAwayUntil, syncGmail } from "@/lib/services/tracking";
import { createUser, testDb, userWithIcp } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});

const EMAIL = "founder@acme.test";
const T0 = new Date("2026-12-01T10:00:00Z");
const at = (days: number) => new Date(T0.getTime() + days * 86_400_000);

/** Copperleaf Bank's first email is sent on 1 December, so follow up 1 is due on the 4th. */
async function sentLead() {
  const { user, google } = await userWithIcp(db, EMAIL);
  const base: ResearchDeps = { google, checkUrl: fixtureCheckUrl };
  const run = await createRun(db, user.id);
  await executeRun(db, run.id, base);
  await draftLeads(db, user.id, await requestDrafts(db, user.id), base);
  const lead = (await db.query.leads.findFirst({ where: and(eq(s.leads.userId, user.id), eq(s.leads.company, "Copperleaf Bank")) }))!;
  const email = (await db.query.messages.findFirst({ where: and(eq(s.messages.leadId, lead.id), eq(s.messages.channel, "email")) }))!;
  const deps = (now: Date) => ({ ...base, now: () => now });
  const a = await approveMessage(db, user.id, email.id, {}, deps(T0));
  simulateSend(EMAIL, a.gmailDraftId!, T0);
  await syncGmail(db, user.id, deps(at(0.1)));
  const get = async () => (await db.query.leads.findFirst({ where: eq(s.leads.id, lead.id) }))!;
  const followUps = () =>
    db.select().from(s.messages).where(and(eq(s.messages.leadId, lead.id), eq(s.messages.stepNumber, 1), inArray(s.messages.status, ["drafted", "flagged"])));
  return { user, deps, thread: a.gmailThreadId!, get, followUps };
}

describe("Out of office replies (T6b)", () => {
  for (const newThread of [false, true]) {
    it(`pauses follow ups until the return date, then carries on (${newThread ? "own" : "same"} thread)`, async () => {
      const { user, deps, thread, get, followUps } = await sentLead();
      simulateAutoReply(EMAIL, thread, "I am away until 10 December with no access to email.", at(1), { newThread });
      const res = await runDaily(db, user.id, deps(at(1.1)));
      expect(res.sync).toMatchObject({ replied: 0, outOfOffice: 1 });
      expect(await get()).toMatchObject({ outreachStatus: "sent", oooUntil: "2026-12-11", oooStated: true });
      expect(res.digest.outOfOffice).toEqual([{ company: "Copperleaf Bank", until: "2026-12-11", stated: true }]);
      expect(res.digest.replies).toEqual([]);

      for (const day of [3.1, 6, 9]) await runDaily(db, user.id, deps(at(day)));
      expect(await followUps()).toEqual([]);
      expect((await get()).outreachStatus).toBe("sent");

      await runDaily(db, user.id, deps(at(10)));
      expect(await followUps()).toHaveLength(1);
      expect((await buildDigest(db, user.id, at(10))).outOfOffice).toEqual([]);
      // Each auto reply is applied once.
      expect(await db.select().from(s.events).where(eq(s.events.type, "out_of_office_detected"))).toHaveLength(1);
    });
  }

  it("waits 7 days when the message has no date, and longer if another arrives", async () => {
    const { user, deps, thread, get } = await sentLead();
    simulateAutoReply(EMAIL, thread, "I am out of the office.", at(1));
    await syncGmail(db, user.id, deps(at(1.1)));
    expect(await get()).toMatchObject({ oooUntil: "2026-12-09", oooStated: false });
    simulateAutoReply(EMAIL, thread, "Back on 20 December.", at(8));
    await syncGmail(db, user.id, deps(at(8.1)));
    expect(await get()).toMatchObject({ oooUntil: "2026-12-20", oooStated: true });
  });

  it("holds back a follow up that was already waiting, and refuses to approve it", async () => {
    const { user, deps, thread, followUps } = await sentLead();
    await runDaily(db, user.id, deps(at(3.1)));
    const [f] = await followUps();
    simulateAutoReply(EMAIL, thread, "I will be back on 12 December.", at(3.2));
    await syncGmail(db, user.id, deps(at(3.3)));

    const q = await listQueue(db, user.id, at(3.4));
    expect(q.paused.map((r) => r.message.id)).toContain(f!.id);
    expect(q.toReview.map((r) => r.message.id)).not.toContain(f!.id);
    expect((await buildDigest(db, user.id, at(3.4))).followUpsDue).toEqual([]);
    await expect(approveMessage(db, user.id, f!.id, {}, deps(at(3.4)))).rejects.toThrow(/out of office.*2026-12-12/);

    expect((await listQueue(db, user.id, at(11))).toReview.map((r) => r.message.id)).toContain(f!.id);
    await approveMessage(db, user.id, f!.id, {}, deps(at(11)));
  });

  it("a real reply still stops the sequence, before or after the auto reply", async () => {
    const { user, deps, thread, get } = await sentLead();
    simulateAutoReply(EMAIL, thread, "I am away until 10 December.", at(1));
    await syncGmail(db, user.id, deps(at(1.1)));
    simulateReply(EMAIL, thread, at(2));
    expect((await syncGmail(db, user.id, deps(at(2.1)))).replied).toBe(1);
    expect(await get()).toMatchObject({ outreachStatus: "replied", oooUntil: null });
  });

  it("an auto reply saying the person has left stops the sequence", async () => {
    const { user, deps, thread, get } = await sentLead();
    simulateAutoReply(EMAIL, thread, "Rhea is no longer with Copperleaf Bank.", at(1));
    await syncGmail(db, user.id, deps(at(1.1)));
    expect((await get()).outreachStatus).toBe("replied");
  });

  it("the user can end the pause, and the same message does not bring it back", async () => {
    const { user, deps, thread, get, followUps } = await sentLead();
    simulateAutoReply(EMAIL, thread, "I am away until 30 December.", at(1));
    await syncGmail(db, user.id, deps(at(1.1)));
    await setAwayUntil(db, user.id, (await get()).id, null);
    await runDaily(db, user.id, deps(at(3.1)));
    expect((await get()).oooUntil).toBeNull();
    expect(await followUps()).toHaveLength(1);
  });

  it("goes by the date where the user is, and by user", async () => {
    const { user, deps, thread, get } = await sentLead();
    simulateAutoReply(EMAIL, thread, "I will be back on 10 December.", at(1));
    await syncGmail(db, user.id, deps(at(1.1)));
    await db.update(s.users).set({ timeZone: "Asia/Kolkata" }).where(eq(s.users.id, user.id));
    const away = async (t: string) => (await buildDigest(db, user.id, new Date(t))).outOfOffice.length;
    expect(await away("2026-12-09T18:00:00Z")).toBe(1); // 23:30 on the 9th in India
    expect(await away("2026-12-09T19:00:00Z")).toBe(0); // 00:30 on the 10th
    const other = await createUser(db, "other@beta.test");
    await expect(setAwayUntil(db, other.id, (await get()).id, null)).rejects.toThrow("Lead not found");
  });
});

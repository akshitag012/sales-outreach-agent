/**
 * M6 tracking and follow up (T1 to T5).
 * - syncGmail (T1): read only calls. A Gmail draft that no longer exists was either sent (its
 *   thread has a SENT message) or deleted. A thread message that is not the user's and is newer
 *   than the first outreach is a reply. An out of office reply is not: it pauses the lead until they are back.
 * - advanceSequences (T2, T3): due leads move to Follow up needed, or to Closed after step 3.
 * - runDaily: sync, advance, draft due follow ups, email the digest (T5), and optionally start a
 *   research run.
 */
import { and, asc, eq, gt, gte, inArray, isNotNull, isNull, lte, ne, notInArray, or } from "drizzle-orm";
import { awayUntil, isAutoReply, saysLeft } from "@/lib/ooo";
import { sendSelfDigest, type SelfDigestResult } from "@/lib/google/self-digest";
import type { GoogleApi, MessageMeta } from "@/lib/google";
import type { Db } from "@/db";
import { events, leads, messages, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { getAccessToken, isConnected } from "@/lib/google/tokens";
import { localParts, todayFor } from "@/lib/today";
import { draftLeads, markMessageSent, requestDrafts, type DraftDeps } from "./drafts";

export type TrackingDeps = DraftDeps;

const DAY = 86_400_000;
const nowOf = (deps: { now?: () => Date }) => deps.now?.() ?? new Date();

/** T3, T4: a reply stops the sequence. Pending drafts for the lead leave the queue. */
export async function markReplied(db: Db, userId: string, leadId: string, at: Date, via: "gmail" | "manual", detectedAt = new Date()) {
  const [row] = await db
    .update(leads)
    .set({ outreachStatus: "replied", nextTouchAt: null, draftRequestedAt: null, oooUntil: null })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId), inArray(leads.outreachStatus, ["sent", "follow_up_needed", "drafted", "approved", ...(via === "manual" ? (["closed"] as const) : [])])))
    .returning();
  if (!row) return false;
  await db
    .update(messages)
    .set({ status: "superseded" })
    .where(and(eq(messages.userId, userId), eq(messages.leadId, leadId), inArray(messages.status, ["drafted", "flagged", "approved"])));
  await track(db, userId, "reply_detected", { leadId, via, at: at.toISOString(), detectedAt: detectedAt.toISOString() });
  return true;
}

/** T6b: records an out of office reply. Not a reply: the sequence stays open and waits until they are back. */
async function markAway(db: Db, userId: string, leadId: string, m: MessageMeta, text: string) {
  const at = new Date(m.date);
  const { until, stated } = awayUntil(text, m.date.slice(0, 10));
  await db
    .update(leads)
    .set({ oooUntil: until, oooStated: stated, oooSeenAt: at })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId)));
  await track(db, userId, "out_of_office_detected", { leadId, until, stated, at: at.toISOString() });
}

/** The user corrects the return date, or ends the pause with null. */
export async function setAwayUntil(db: Db, userId: string, leadId: string, until: string | null) {
  if (until !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(until) || Number.isNaN(Date.parse(until)))) throw new Error("Pick a date");
  const rows = await db
    .update(leads)
    .set({ oooUntil: until, oooStated: until !== null })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId)))
    .returning({ id: leads.id });
  if (!rows.length) throw new Error("Lead not found");
  await track(db, userId, "out_of_office_changed", { leadId, until });
}

/** T1: checks every approved Gmail draft and every sent thread. */
export async function syncGmail(db: Db, userId: string, deps: DraftDeps) {
  const out = { sent: 0, deleted: 0, replied: 0, outOfOffice: 0 };
  if (!(await isConnected(db, userId))) return out;
  const token = await getAccessToken(db, userId, deps.google);

  const approved = await db
    .select()
    .from(messages)
    .where(and(eq(messages.userId, userId), eq(messages.status, "approved"), eq(messages.channel, "email"), isNotNull(messages.gmailDraftId)));
  for (const m of approved) {
    if (await deps.google.getDraft(token, m.gmailDraftId!)) continue;
    const thread = m.gmailThreadId ? await deps.google.getThread(token, m.gmailThreadId) : [];
    const after = m.approvedAt?.getTime() ?? 0;
    const sentMsg =
      thread.find((t) => t.id === m.gmailMessageId && t.labelIds.includes("SENT")) ??
      thread.filter((t) => t.labelIds.includes("SENT") && Date.parse(t.date) >= after - 60_000).at(-1);
    if (sentMsg) {
      await markMessageSent(db, userId, m.id, new Date(sentMsg.date), sentMsg.id);
      out.sent++;
    } else {
      // The user deleted the Gmail draft: nothing went out. Put the lead back so they can redraft or reject.
      // A lead that was turned down, replied or closed in the meantime stays that way.
      await db.update(messages).set({ status: "superseded" }).where(and(eq(messages.userId, userId), eq(messages.id, m.id)));
      await db
        .update(leads)
        .set({
          outreachStatus: m.stepNumber === 0 ? "not_contacted" : "follow_up_needed",
          draftError: "The Gmail draft was deleted before it was sent. Draft again or reject the lead.",
        })
        .where(and(eq(leads.userId, userId), eq(leads.id, m.leadId), notInArray(leads.outreachStatus, ["rejected", "replied", "closed"])));
      out.deleted++;
    }
  }

  const sent = await db
    .select({ leadId: messages.leadId, threadId: messages.gmailThreadId, sentAt: messages.sentAt, to: messages.toEmail, seenAt: leads.oooSeenAt })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, userId)))
    .where(
      and(
        eq(messages.userId, userId),
        eq(messages.status, "sent"),
        eq(messages.channel, "email"),
        isNotNull(messages.gmailThreadId),
        inArray(leads.outreachStatus, ["sent", "follow_up_needed", "drafted", "approved"]),
      ),
    )
    .orderBy(asc(messages.sentAt));
  const byLead = new Map<string, { threads: Set<string>; firstSent: number; to: string | null; seen: number }>();
  for (const r of sent) {
    const e = byLead.get(r.leadId) ?? { threads: new Set<string>(), firstSent: r.sentAt?.getTime() ?? 0, to: r.to, seen: r.seenAt?.getTime() ?? 0 };
    e.threads.add(r.threadId!);
    byLead.set(r.leadId, e);
  }
  for (const [leadId, { threads, firstSent, to, seen }] of byLead) {
    const incoming: MessageMeta[] = [];
    for (const threadId of threads) {
      const thread = await deps.google.getThread(token, threadId);
      incoming.push(...thread.filter((t) => !t.labelIds.includes("SENT") && !t.labelIds.includes("DRAFT") && Date.parse(t.date) > firstSent));
    }
    let reply = incoming.find((t) => !isAutoReply(t));
    if (!reply) {
      // An out of office reply has its own subject, so Gmail often puts it in a thread of its own.
      if (to) {
        const days = Math.ceil((Math.max(Date.now(), nowOf(deps).getTime()) - firstSent) / DAY) + 1;
        const found = await deps.google.searchMessages(token, `from:${to} newer_than:${days}d`, 20);
        incoming.push(...found.filter((t) => !threads.has(t.threadId) && Date.parse(t.date) > firstSent && isAutoReply(t)));
      }
      const latest = incoming.filter((t) => Date.parse(t.date) > seen).sort((x, y) => Date.parse(y.date) - Date.parse(x.date))[0];
      if (latest) {
        // The text is read for the return date and not stored.
        const text = `${latest.subject}\n\n${(await deps.google.getMessage(token, latest.id)).body || latest.snippet}`;
        if (saysLeft(text)) reply = latest;
        else {
          await markAway(db, userId, leadId, latest, text);
          out.outOfOffice++;
        }
      }
    }
    if (reply && (await markReplied(db, userId, leadId, new Date(reply.date), "gmail", nowOf(deps)))) out.replied++;
  }
  return out;
}

/** T2, T3: due leads need a follow up, or close after step 3. Leads out of office wait. Returns leads that need a follow up draft. */
export async function advanceSequences(db: Db, userId: string, now = new Date()) {
  const present = or(isNull(leads.oooUntil), lte(leads.oooUntil, await todayFor(db, userId, now)));
  const due = await db
    .select()
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "sent"), lte(leads.nextTouchAt, now), present));
  const closed: string[] = [];
  for (const l of due) {
    if (l.currentStep >= 3) {
      await db.update(leads).set({ outreachStatus: "closed", nextTouchAt: null }).where(and(eq(leads.userId, userId), eq(leads.id, l.id)));
      closed.push(l.id);
    } else {
      await db.update(leads).set({ outreachStatus: "follow_up_needed" }).where(and(eq(leads.userId, userId), eq(leads.id, l.id)));
    }
  }
  const needing = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "follow_up_needed"), present));
  return { followUps: needing.map((r) => r.id), closed };
}

export type Digest = {
  awaitingApproval: { company: string; stepNumber: number; channel: string }[];
  followUpsDue: { company: string; stepNumber: number }[];
  replies: { company: string; at: string }[];
  /** T6b: leads whose follow ups wait until they are back. */
  outOfOffice: { company: string; until: string; stated: boolean }[];
};

/** T5: drafts awaiting approval, follow ups due today, replies since yesterday. Shown on the home page. */
export async function buildDigest(db: Db, userId: string, now = new Date()): Promise<Digest> {
  const today = await todayFor(db, userId, now);
  const present = or(isNull(leads.oooUntil), lte(leads.oooUntil, today));
  const active = await db
    .select({ company: leads.company, stepNumber: messages.stepNumber, channel: messages.channel })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, userId)))
    .where(and(eq(messages.userId, userId), inArray(messages.status, ["drafted", "flagged"]), ne(leads.outreachStatus, "rejected"), present))
    .orderBy(asc(leads.company));
  const waitingForDraft = await db
    .select({ company: leads.company, currentStep: leads.currentStep })
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "follow_up_needed"), present));
  const outOfOffice = await db
    .select({ company: leads.company, until: leads.oooUntil, stated: leads.oooStated })
    .from(leads)
    .where(and(eq(leads.userId, userId), gt(leads.oooUntil, today), inArray(leads.outreachStatus, ["sent", "follow_up_needed", "drafted", "approved"])))
    .orderBy(asc(leads.oooUntil));
  // Replies found in the last 24 hours (by when the app found them, so a daily digest never misses one).
  const replyEvents = await db
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.type, "reply_detected"), gte(events.createdAt, new Date(Math.min(now.getTime(), Date.now()) - 30 * DAY))));
  const since = now.getTime() - DAY;
  const found = (e: (typeof replyEvents)[number]) => Date.parse(String(e.payload?.detectedAt ?? e.createdAt.toISOString()));
  const recent = replyEvents.filter((e) => found(e) >= since && found(e) <= now.getTime());
  const ids = recent.map((e) => String(e.payload?.leadId));
  const replyLeads = ids.length
    ? await db.select({ id: leads.id, company: leads.company }).from(leads).where(and(eq(leads.userId, userId), inArray(leads.id, ids)))
    : [];
  return {
    awaitingApproval: active,
    followUpsDue: [
      ...active.filter((a) => a.stepNumber > 0).map((a) => ({ company: a.company, stepNumber: a.stepNumber })),
      ...waitingForDraft.map((l) => ({ company: l.company, stepNumber: l.currentStep + 1 })),
    ],
    replies: recent.map((e) => ({
      company: replyLeads.find((l) => l.id === e.payload?.leadId)?.company ?? "A lead",
      at: String(e.payload?.at ?? ""),
    })),
    outOfOffice: outOfOffice.map((l) => ({ ...l, until: l.until! })),
  };
}

/** The 9 AM job for one user. Each part is independent, so one failure does not stop the rest. */
export async function runDaily(db: Db, userId: string, deps: TrackingDeps) {
  const now = nowOf(deps);
  const sync = await syncGmail(db, userId, deps);
  const { followUps, closed } = await advanceSequences(db, userId, now);
  const queued = await requestDrafts(db, userId, followUps, now);
  const drafted = await draftLeads(db, userId, queued, deps);
  // T5: the digest is on the home page, and emailed to the user's own Gmail only if they opted in.
  const digest = await buildDigest(db, userId, now);
  const emailed = await emailDigest(db, userId, deps.google, digest);
  await db.update(users).set({ lastDailyAt: now }).where(eq(users.id, userId));
  return { sync, closed: closed.length, followUpsDrafted: drafted.drafted, digest, emailed };
}

/** Never lets a failed digest email stop the daily run. */
export async function emailDigest(db: Db, userId: string, google: GoogleApi, digest: Digest): Promise<SelfDigestResult> {
  try {
    return await sendSelfDigest(db, userId, { google, digest });
  } catch (e) {
    console.error("Digest email failed", (e as Error).message);
    return { sent: false, skipped: (e as Error).message };
  }
}

export const DAILY_HOUR = 9;

/** Users whose local time is 9 AM and who have not had today's run yet (checked hourly). */
export async function usersDueForDaily(db: Db, now = new Date()) {
  // A scheduler query across users: it reads only ids, time zones and the last run time.
  const all = await db.select({ id: users.id, timeZone: users.timeZone, lastDailyAt: users.lastDailyAt }).from(users);
  return all
    .filter((u) => {
      const here = localParts(now, u.timeZone);
      if (here.hour !== DAILY_HOUR) return false;
      return !u.lastDailyAt || localParts(u.lastDailyAt, u.timeZone).date !== here.date;
    })
    .map((u) => u.id);
}

/**
 * M6 tracking and follow up (T1 to T5).
 * - syncGmail (T1): read only calls. A Gmail draft that no longer exists was either sent (its
 *   thread has a SENT message) or deleted. A thread message that is not the user's and is newer
 *   than the first outreach is a reply.
 * - advanceSequences (T2, T3): due leads move to Follow up needed, or to Closed after step 3.
 * - runDaily: sync, advance, draft due follow ups, email the digest (T5), and optionally start a
 *   research run.
 */
import { and, asc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import type { Db } from "@/db";
import { events, leads, messages, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { getMailer, type Mailer } from "@/lib/email";
import { getAccessToken, isConnected } from "@/lib/google/tokens";
import { draftLeads, markMessageSent, requestDrafts, type DraftDeps } from "./drafts";

export type TrackingDeps = DraftDeps & { mailer?: Mailer };

const DAY = 86_400_000;
const nowOf = (deps: { now?: () => Date }) => deps.now?.() ?? new Date();

/** T3, T4: a reply stops the sequence. Pending drafts for the lead leave the queue. */
export async function markReplied(db: Db, userId: string, leadId: string, at: Date, via: "gmail" | "manual", detectedAt = new Date()) {
  const [row] = await db
    .update(leads)
    .set({ outreachStatus: "replied", nextTouchAt: null, draftRequestedAt: null })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId), inArray(leads.outreachStatus, ["sent", "follow_up_needed", "drafted", "approved"])))
    .returning();
  if (!row) return false;
  await db
    .update(messages)
    .set({ status: "superseded" })
    .where(and(eq(messages.userId, userId), eq(messages.leadId, leadId), inArray(messages.status, ["drafted", "flagged", "approved"])));
  await track(db, userId, "reply_detected", { leadId, via, at: at.toISOString(), detectedAt: detectedAt.toISOString() });
  return true;
}

/** T1: checks every approved Gmail draft and every sent thread. */
export async function syncGmail(db: Db, userId: string, deps: DraftDeps) {
  const out = { sent: 0, deleted: 0, replied: 0 };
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
      await db.update(messages).set({ status: "superseded" }).where(and(eq(messages.userId, userId), eq(messages.id, m.id)));
      await db
        .update(leads)
        .set({
          outreachStatus: m.stepNumber === 0 ? "not_contacted" : "follow_up_needed",
          draftError: "The Gmail draft was deleted before it was sent. Draft again or reject the lead.",
        })
        .where(and(eq(leads.userId, userId), eq(leads.id, m.leadId)));
      out.deleted++;
    }
  }

  const sent = await db
    .select({ leadId: messages.leadId, threadId: messages.gmailThreadId, sentAt: messages.sentAt })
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
  const byLead = new Map<string, { threads: Set<string>; firstSent: number }>();
  for (const r of sent) {
    const e = byLead.get(r.leadId) ?? { threads: new Set<string>(), firstSent: r.sentAt?.getTime() ?? 0 };
    e.threads.add(r.threadId!);
    byLead.set(r.leadId, e);
  }
  for (const [leadId, { threads, firstSent }] of byLead) {
    for (const threadId of threads) {
      const thread = await deps.google.getThread(token, threadId);
      const reply = thread.find((t) => !t.labelIds.includes("SENT") && !t.labelIds.includes("DRAFT") && Date.parse(t.date) > firstSent);
      if (reply) {
        if (await markReplied(db, userId, leadId, new Date(reply.date), "gmail", nowOf(deps))) out.replied++;
        break;
      }
    }
  }
  return out;
}

/** T2, T3: due leads need a follow up, or close after step 3. Returns leads that need a follow up draft. */
export async function advanceSequences(db: Db, userId: string, now = new Date()) {
  const due = await db
    .select()
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "sent"), lte(leads.nextTouchAt, now)));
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
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "follow_up_needed")));
  return { followUps: needing.map((r) => r.id), closed };
}

export type Digest = {
  awaitingApproval: { company: string; stepNumber: number; channel: string }[];
  followUpsDue: { company: string; stepNumber: number }[];
  replies: { company: string; at: string }[];
};

/** T5: drafts awaiting approval, follow ups due today, replies since yesterday. */
export async function buildDigest(db: Db, userId: string, now = new Date()): Promise<Digest> {
  const active = await db
    .select({ company: leads.company, stepNumber: messages.stepNumber, channel: messages.channel })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, userId)))
    .where(and(eq(messages.userId, userId), inArray(messages.status, ["drafted", "flagged"])))
    .orderBy(asc(leads.company));
  const waitingForDraft = await db
    .select({ company: leads.company, currentStep: leads.currentStep })
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.outreachStatus, "follow_up_needed")));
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
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function renderDigest(d: Digest, appUrl: string) {
  const subject = `${plural(d.awaitingApproval.length, "draft")} to approve, ${plural(d.followUpsDue.length, "follow up")} due, ${plural(d.replies.length, "reply", "replies")}`;
  const sections: [string, string[]][] = [
    ["Drafts awaiting approval", d.awaitingApproval.map((a) => `${a.company}: ${a.stepNumber === 0 ? "first outreach" : `follow up ${a.stepNumber}`} (${a.channel === "email" ? "email" : "LinkedIn"})`)],
    ["Follow ups due today", d.followUpsDue.map((f) => `${f.company}: follow up ${f.stepNumber}`)],
    ["Replies since yesterday", d.replies.map((r) => r.company)],
  ];
  const text = [
    "Good morning. Here is your outreach for today.",
    ...sections.map(([h, items]) => `${h} (${items.length})\n${items.map((i) => `- ${i}`).join("\n") || "- None"}`),
    `Review drafts: ${appUrl}/drafts`,
    "Nothing is sent without you: approved emails wait in your Gmail drafts.",
  ].join("\n\n");
  const html = `<p>Good morning. Here is your outreach for today.</p>${sections
    .map(([h, items]) => `<h3>${esc(h)} (${items.length})</h3><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("") || "<li>None</li>"}</ul>`)
    .join("")}<p><a href="${esc(appUrl)}/drafts">Review drafts</a></p><p>Nothing is sent without you: approved emails wait in your Gmail drafts.</p>`;
  return { subject, text, html };
}

export async function sendDigest(db: Db, userId: string, deps: { mailer?: Mailer; now?: () => Date }) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) return null;
  const digest = await buildDigest(db, userId, nowOf(deps));
  const mail = renderDigest(digest, process.env.AUTH_URL ?? "http://localhost:3000");
  const res = await (deps.mailer ?? getMailer()).deliverDigest({ to: user.email, ...mail });
  await track(db, userId, "digest_sent", {
    awaiting: digest.awaitingApproval.length,
    followUps: digest.followUpsDue.length,
    replies: digest.replies.length,
    skipped: res.skipped ?? null,
  });
  return { digest, ...res };
}

/** The 9 AM job for one user. Each part is independent, so one failure does not stop the rest. */
export async function runDaily(db: Db, userId: string, deps: TrackingDeps) {
  const now = nowOf(deps);
  const sync = await syncGmail(db, userId, deps);
  const { followUps, closed } = await advanceSequences(db, userId, now);
  const queued = await requestDrafts(db, userId, followUps, now);
  const drafted = await draftLeads(db, userId, queued, deps);
  const digest = await sendDigest(db, userId, deps);
  await db.update(users).set({ lastDailyAt: now }).where(eq(users.id, userId));
  return { sync, closed: closed.length, followUpsDrafted: drafted.drafted, digest };
}

/** Local hour and date of an instant in a time zone. */
export function localParts(at: Date, timeZone: string) {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" });
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) };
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

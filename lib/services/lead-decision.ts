/**
 * The user's verdict on a lead, from Outreach AI. It can be changed at any time: a lead turned down by mistake comes
 * back with the drafts it had.
 */
import { and, eq, gt } from "drizzle-orm";
import type { Db } from "@/db";
import { leads, messages } from "@/db/schema";
import { track } from "@/lib/analytics";
import { nextTouchAfter } from "@/lib/services/drafts";
import { likeLead, rejectLead } from "@/lib/services/research";

type Lead = typeof leads.$inferSelect;

async function own(db: Db, userId: string, leadId: string) {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new Error("Lead not found");
  return lead;
}

/** Puts a turned down lead back where its messages say it was. */
async function reopen(db: Db, userId: string, lead: Lead, now: Date) {
  const msgs = await db.query.messages.findMany({ where: and(eq(messages.userId, userId), eq(messages.leadId, lead.id)) });
  const sent = msgs.filter((m) => m.status === "sent");
  const lastSent = Math.max(-1, ...sent.map((m) => m.stepNumber));
  // Drafts for a step after the last one sent. One left over on the other channel does not hold up a sent lead.
  const ahead = msgs.filter((m) => m.stepNumber > lastSent);
  const has = (...s: (typeof msgs)[number]["status"][]) => ahead.some((m) => s.includes(m.status));
  const status: Lead["outreachStatus"] = has("approved") ? "approved" : has("drafted", "flagged") ? "drafted" : sent.length ? "sent" : "not_contacted";
  if (status === "not_contacted" || status === "sent") {
    // Turning down a lead on the Drafts page also drops its drafts. Clear those so new ones can be written.
    await db
      .update(messages)
      .set({ status: "superseded" })
      .where(and(eq(messages.userId, userId), eq(messages.leadId, lead.id), eq(messages.status, "rejected"), gt(messages.stepNumber, lastSent)));
  }
  // An email approved before the verdict may have been sent from Gmail after it.
  const currentStep = Math.max(lead.currentStep, lastSent);
  const lastOutreachAt = sent.reduce<Date | null>((at, m) => (m.sentAt && (!at || m.sentAt > at) ? m.sentAt : at), lead.lastOutreachAt);
  const nextTouchAt = sent.length ? await nextTouchAfter(db, userId, lead.id, currentStep, lastOutreachAt ?? now) : null;
  await db
    .update(leads)
    .set({ outreachStatus: status, currentStep, lastOutreachAt, nextTouchAt })
    .where(and(eq(leads.userId, userId), eq(leads.id, lead.id)));
  await track(db, userId, "lead_reopened", { leadId: lead.id, status });
}

/** A good fit: goes into later runs as an example to find more of. Undoes an earlier "not a fit". */
export async function markGoodFit(db: Db, userId: string, leadId: string, note: string, now = new Date()) {
  const lead = await own(db, userId, leadId);
  if (lead.outreachStatus === "rejected") await reopen(db, userId, lead, now);
  if (lead.rejectedReason) {
    await db.update(leads).set({ rejectedReason: null }).where(and(eq(leads.userId, userId), eq(leads.id, leadId)));
  }
  return likeLead(db, userId, leadId, note);
}

/** Not a fit: outreach stops and the reason steers the next run. A lead that already replied or closed keeps that status. */
export async function markNotAFit(db: Db, userId: string, leadId: string, reason: string) {
  const lead = await own(db, userId, leadId);
  if (lead.outreachStatus !== "replied" && lead.outreachStatus !== "closed") return rejectLead(db, userId, leadId, reason);
  const text = reason.trim().slice(0, 500);
  if (!text) throw new Error("Give a reason so the next run can learn from it");
  const [row] = await db
    .update(leads)
    .set({ fitFeedback: "bad", fitNote: text, rejectedReason: text })
    .where(and(eq(leads.userId, userId), eq(leads.id, leadId)))
    .returning();
  await track(db, userId, "lead_rejected", { leadId, reason: text.slice(0, 200) });
  return row!;
}

/**
 * Pilot metrics for /admin (PRD observability). This is the one place that reads across users,
 * and only for emails in ADMIN_EMAILS. Each user's numbers are still computed from rows filtered
 * by that user's id.
 */
import { and, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { leads, llmCalls, messages, users } from "@/db/schema";

export function isAdmin(email: string | null | undefined) {
  const list = (process.env.ADMIN_EMAILS ?? "")
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return !!email && list.includes(email.toLowerCase());
}

export type UserMetrics = {
  userId: string;
  email: string;
  signedUpAt: Date;
  minutesToFirstApproval: number | null;
  approved: number;
  approvedWithoutEdits: number;
  shareApprovedWithoutEdits: number | null;
  leads: number;
  rejected: number;
  rejectionReasons: string[];
  leadsContacted: number;
  replies: number;
  repliesPerSent: number | null;
  costUsd: number;
  costPerLead: number | null;
  costPerApprovedDraft: number | null;
};

const DRAFT_STEPS = ["draft_writer", "quality_check", "follow_up_writer"];
const ratio = (a: number, b: number) => (b ? a / b : null);

export async function userMetrics(db: Db, userId: string): Promise<UserMetrics | null> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) return null;
  const [msgs, leadRows, calls] = await Promise.all([
    db.select().from(messages).where(and(eq(messages.userId, userId), isNotNull(messages.approvedAt))),
    db.select().from(leads).where(eq(leads.userId, userId)),
    db.select().from(llmCalls).where(eq(llmCalls.userId, userId)),
  ]);
  const firstApproval = msgs.reduce<Date | null>((min, m) => (!min || m.approvedAt! < min ? m.approvedAt! : min), null);
  const unedited = msgs.filter((m) => m.editDistance === 0).length;
  const rejected = leadRows.filter((l) => l.outreachStatus === "rejected");
  const contacted = leadRows.filter((l) => l.lastOutreachAt);
  const replies = leadRows.filter((l) => l.outreachStatus === "replied").length;
  const sum = (steps?: string[]) => calls.filter((c) => !steps || steps.includes(c.step)).reduce((a, c) => a + c.costUsd, 0);
  return {
    userId: user.id,
    email: user.email,
    signedUpAt: user.createdAt,
    minutesToFirstApproval: firstApproval ? Math.round((firstApproval.getTime() - user.createdAt.getTime()) / 60_000) : null,
    approved: msgs.length,
    approvedWithoutEdits: unedited,
    shareApprovedWithoutEdits: ratio(unedited, msgs.length),
    leads: leadRows.length,
    rejected: rejected.length,
    rejectionReasons: rejected
      .filter((l) => l.rejectedReason)
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime())
      .slice(0, 3)
      .map((l) => l.rejectedReason!),
    leadsContacted: contacted.length,
    replies,
    repliesPerSent: ratio(replies, contacted.length),
    costUsd: sum(),
    costPerLead: ratio(sum(["lead_research"]), leadRows.length),
    costPerApprovedDraft: ratio(sum(DRAFT_STEPS), msgs.length),
  };
}

export async function allUserMetrics(db: Db) {
  const ids = await db.select({ id: users.id }).from(users);
  const rows = await Promise.all(ids.map((u) => userMetrics(db, u.id)));
  return rows.filter((r): r is UserMetrics => !!r).sort((a, b) => b.signedUpAt.getTime() - a.signedUpAt.getTime());
}

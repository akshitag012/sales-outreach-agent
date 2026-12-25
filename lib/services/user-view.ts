/**
 * The user view (/today): each open lead with its waiting drafts, the user's own LinkedIn connections at that
 * company, and the counts for the strip at the top. Every query filters by user_id.
 */
import { and, desc, eq, gte, inArray, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { leads, messages, users } from "@/db/schema";
import { isConnected } from "@/lib/google/tokens";
import { localParts } from "@/lib/today";
import { connectionCount, connectionsAtLeads, type WarmConnection } from "@/lib/services/connections";

type Lead = typeof leads.$inferSelect;
type Message = typeof messages.$inferSelect;

export type LeadCard = {
  lead: Lead;
  /** Drafts waiting for review, and approved messages not yet marked sent. One per channel, first touch or the current follow up. */
  messages: Message[];
  warm: WarmConnection[];
  isNew: boolean;
  state: "ready" | "writing" | "failed" | "not_drafted" | "approved";
};

const OPEN: Lead["outreachStatus"][] = ["not_contacted", "drafted", "approved", "follow_up_needed"];

export async function userView(db: Db, userId: string, now = new Date()) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const tz = user?.timeZone ?? "UTC";
  const today = localParts(now, tz).date;
  const open = await db.query.leads.findMany({
    where: and(eq(leads.userId, userId), inArray(leads.outreachStatus, OPEN)),
    orderBy: [desc(leads.createdAt)],
    limit: 60,
  });
  const ids = open.map((l) => l.id);
  const msgs = ids.length
    ? await db.query.messages.findMany({
        where: and(eq(messages.userId, userId), inArray(messages.leadId, ids), inArray(messages.status, ["drafted", "flagged", "approved"])),
        orderBy: [desc(messages.createdAt)],
      })
    : [];
  const warm = await connectionsAtLeads(db, userId, open);
  const byLead = new Map<string, Message[]>();
  for (const m of msgs) byLead.set(m.leadId, [...(byLead.get(m.leadId) ?? []), m]);

  const cards: LeadCard[] = open.map((lead) => {
    // Out of office leads wait in the setup view's queue; here they are left out until they are back.
    const list = (byLead.get(lead.id) ?? []).sort((a, b) => (a.channel === b.channel ? 0 : a.channel === "email" ? -1 : 1));
    const waiting = list.some((m) => m.status !== "approved");
    const state: LeadCard["state"] = waiting
      ? "ready"
      : lead.draftRequestedAt
        ? "writing"
        : lead.draftError
          ? "failed"
          : list.length
            ? "approved"
            : "not_drafted";
    return { lead, messages: list, warm: warm.get(lead.id) ?? [], isNew: localParts(lead.createdAt, tz).date === today, state };
  });
  const visible = cards.filter((c) => !(c.lead.oooUntil && c.lead.oooUntil > today) && !(c.state === "not_drafted" && c.lead.outreachStatus !== "not_contacted"));

  const weekAgo = new Date(now.getTime() - 7 * 86_400_000);
  const sentThisWeek = await db.$count(messages, and(eq(messages.userId, userId), isNotNull(messages.sentAt), gte(messages.sentAt, weekAgo)));
  return {
    user: user!,
    today,
    cards: visible,
    counts: {
      newToday: visible.filter((c) => c.isNew).length,
      toReview: visible.filter((c) => c.state === "ready").length,
      toSend: visible.reduce((n, c) => n + c.messages.filter((m) => m.status === "approved" && m.channel === "linkedin").length, 0),
      sentThisWeek,
    },
    gmailConnected: await isConnected(db, userId),
    connections: await connectionCount(db, userId),
  };
}

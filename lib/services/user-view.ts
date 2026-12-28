/**
 * Outreach AI (/outreach): every lead the user has, whatever its status, with its waiting drafts, what was already
 * sent, and the user's own LinkedIn connections at that company. Every query filters by user_id.
 */
import { and, asc, desc, eq, inArray, ne, or } from "drizzle-orm";
import type { Db } from "@/db";
import { leads, messages, researchRuns, users } from "@/db/schema";
import { isConnected } from "@/lib/google/tokens";
import { isAway } from "@/lib/ooo";
import { clientList } from "@/lib/services/clients";
import { signalOf, type Signal } from "@/lib/signals";
import { CLAIM_MINUTES } from "@/lib/services/company-profile";
import { connectionCount, connectionsAtLeads, type WarmConnection } from "@/lib/services/connections";
import { localParts } from "@/lib/today";

type Lead = typeof leads.$inferSelect;
type Message = typeof messages.$inferSelect;

/**
 * The lists the user can switch between. A lead can be in more than one, for example a good fit already contacted.
 * "todo": it needs a verdict, or it has a draft to review, a LinkedIn message to send or a draft that failed.
 */
export type LeadList = "all" | "todo" | "good" | "bad" | "contacted";

export type LeadRow = {
  lead: Lead;
  /** Drafts waiting for review, and approved messages not yet marked sent, email first. */
  messages: Message[];
  sent: Message[];
  warm: WarmConnection[];
  isNew: boolean;
  /** Day the lead arrived, yyyy-mm-dd where the user is. */
  added: string;
  /** What there is to do in the drafts panel. "idle" means nothing for now. */
  state: "ready" | "writing" | "failed" | "not_drafted" | "approved" | "idle";
  /** A draft is being written, perhaps next to one that is already waiting. */
  drafting: boolean;
  /** Where the lead stands, in a few words. Null when the user's verdict says it all. */
  status: string | null;
  lists: LeadList[];
  /** Channels whose first message the user chose not to send, while that can still be undone. */
  skipped: Message["channel"][];
  /** The kind of news the lead was picked for. Null when it fits none. */
  kind: Signal | null;
  /** What the company does, or how the lead compares with the client list, is being worked out right now. */
  looking: boolean;
};

/** The search for leads: the one running now, or the last one if it just ended. */
export type SearchView = { running: boolean; found: number; target: number; startedAt: string; /** Why it ended early, or found nothing. */ note: string | null };

/** Leads loaded at once. The page says so when there are more. */
export const LEADS_SHOWN = 200;

const FINISHED: Lead["outreachStatus"][] = ["replied", "closed", "rejected"];
const CONTACTED: Lead["outreachStatus"][] = ["sent", "follow_up_needed", "replied", "closed"];
const UNDECIDED: Lead["outreachStatus"][] = ["not_contacted", "drafted"];

type Standing = Pick<Lead, "fitFeedback" | "outreachStatus" | "lastOutreachAt" | "draftError" | "draftRequestedAt" | "oooUntil">;

/** `waiting`: a draft to review or an approved LinkedIn message to send. */
export function listsFor(l: Standing, waiting: boolean, today: string): LeadList[] {
  const bad = l.fitFeedback === "bad" || l.outreachStatus === "rejected";
  const good = !bad && l.fitFeedback === "good";
  const contacted = !!l.lastOutreachAt || CONTACTED.includes(l.outreachStatus);
  const undecided = !good && !contacted && UNDECIDED.includes(l.outreachStatus);
  const stuck = !l.draftRequestedAt && (!!l.draftError || l.outreachStatus === "not_contacted");
  const todo = !bad && !FINISHED.includes(l.outreachStatus) && !isAway(l.oooUntil, today) && (undecided || waiting || stuck);
  return [
    "all",
    ...(todo ? (["todo"] as const) : []),
    ...(good ? (["good"] as const) : []),
    ...(bad ? (["bad"] as const) : []),
    ...(contacted ? (["contacted"] as const) : []),
  ];
}

/** A search shows on the page until this long after it ended. */
const JUST_ENDED_MINUTES = 30;
/** A search still marked as running after this long has died. */
const SEARCH_MINUTES = 45;

export async function searchView(db: Db, userId: string, now: Date): Promise<SearchView | null> {
  const run = await db.query.researchRuns.findFirst({ where: eq(researchRuns.userId, userId), orderBy: desc(researchRuns.createdAt) });
  if (!run) return null;
  const since = (d: Date | null) => (d ? (now.getTime() - d.getTime()) / 60_000 : Infinity);
  const running = (run.status === "queued" || run.status === "running") && since(run.createdAt) < SEARCH_MINUTES;
  if (!running && since(run.finishedAt) > JUST_ENDED_MINUTES) return null;
  return { running, found: run.leadsCompleted, target: run.leadTarget, startedAt: run.createdAt.toISOString(), note: running ? null : run.error };
}

/** True while a company lookup is queued or running for the lead. */
const beingLookedUp = (l: Lead, now: Date) => !l.companyProfile && !!l.companyRequestedAt && l.companyRequestedAt.getTime() > now.getTime() - CLAIM_MINUTES * 60_000;

const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

function stateOf(lead: Lead, waiting: Message[]): LeadRow["state"] {
  if (FINISHED.includes(lead.outreachStatus)) return "idle";
  // Messages that are there always show. A draft being written, or one that failed, is noted next to them.
  if (waiting.some((m) => m.status !== "approved")) return "ready";
  if (waiting.length) return "approved";
  if (lead.draftRequestedAt) return "writing";
  if (lead.draftError) return "failed";
  return lead.outreachStatus === "not_contacted" || lead.outreachStatus === "follow_up_needed" ? "not_drafted" : "idle";
}

function statusOf(lead: Lead, state: LeadRow["state"], waiting: Message[], sent: Message[], today: string, tz: string): string | null {
  if (lead.outreachStatus === "rejected") return null;
  if (lead.outreachStatus === "replied") return "Replied";
  if (lead.outreachStatus === "closed") return "Closed, no reply";
  if (isAway(lead.oooUntil, today)) return `Away until ${shortDate(lead.oooUntil!)}`;
  if (state === "writing") return "Writing drafts";
  if (lead.draftError && !lead.draftRequestedAt) return "Draft failed";
  if (state === "ready") {
    if (waiting.some((m) => m.stepNumber > 0)) return "Follow up to review";
    return waiting.filter((m) => m.status !== "approved").length > 1 ? "Drafts to review" : "Draft to review";
  }
  if (state === "approved") return waiting.some((m) => m.channel === "linkedin") ? "Ready to send" : "In Gmail drafts";
  if (state === "not_drafted") return lead.outreachStatus === "follow_up_needed" ? "Follow up due" : "No drafts yet";
  const last = sent.reduce<Date | null>((at, m) => (m.sentAt && (!at || m.sentAt > at) ? m.sentAt : at), lead.lastOutreachAt);
  return last ? `Sent ${shortDate(localParts(last, tz).date)}` : "No drafts left";
}

export async function userView(db: Db, userId: string, opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const tz = user?.timeZone ?? "UTC";
  const today = localParts(now, tz).date;
  // Leads of one run arrive seconds apart; the ID keeps the order steady when two share a time.
  const newestFirst = [desc(leads.createdAt), desc(leads.id)];
  const standings = await db
    .select({
      id: leads.id,
      fitFeedback: leads.fitFeedback,
      outreachStatus: leads.outreachStatus,
      lastOutreachAt: leads.lastOutreachAt,
      draftError: leads.draftError,
      draftRequestedAt: leads.draftRequestedAt,
      oooUntil: leads.oooUntil,
    })
    .from(leads)
    .where(eq(leads.userId, userId))
    .orderBy(...newestFirst);
  const waitingRows = await db
    .selectDistinct({ leadId: messages.leadId })
    .from(messages)
    .where(
      and(
        eq(messages.userId, userId),
        or(inArray(messages.status, ["drafted", "flagged"]), and(eq(messages.status, "approved"), eq(messages.channel, "linkedin"))),
      ),
    );
  const hasWaiting = new Set(waitingRows.map((r) => r.leadId));
  const lists = new Map(standings.map((l) => [l.id, listsFor(l, hasWaiting.has(l.id), today)]));
  const counts: Record<LeadList, number> = { all: 0, todo: 0, good: 0, bad: 0, contacted: 0 };
  for (const list of lists.values()) for (const k of list) counts[k]++;

  // The newest leads, and every older one that still needs something from the user.
  const ids = standings.filter((l, i) => opts.limit === undefined || i < opts.limit || lists.get(l.id)!.includes("todo")).map((l) => l.id);
  const found = ids.length
    ? await db.query.leads.findMany({ where: and(eq(leads.userId, userId), inArray(leads.id, ids)), orderBy: newestFirst })
    : [];
  const msgs = ids.length
    ? await db.query.messages.findMany({
        where: and(eq(messages.userId, userId), inArray(messages.leadId, ids), ne(messages.status, "superseded")),
        orderBy: [asc(messages.stepNumber), asc(messages.createdAt)],
      })
    : [];
  const warm = await connectionsAtLeads(db, userId, found);
  const byLead = new Map<string, Message[]>();
  for (const m of msgs) byLead.set(m.leadId, [...(byLead.get(m.leadId) ?? []), m]);

  const rows: LeadRow[] = found.map((lead) => {
    const mine = byLead.get(lead.id) ?? [];
    const sent = mine.filter((m) => m.status === "sent");
    // Nothing is left to approve once a lead has replied, closed or been turned down.
    const waiting = FINISHED.includes(lead.outreachStatus)
      ? []
      : mine.filter((m) => m.status !== "sent" && m.status !== "rejected").sort((a, b) => (a.channel === b.channel ? 0 : a.channel === "email" ? -1 : 1));
    const state = stateOf(lead, waiting);
    const added = localParts(lead.createdAt, tz).date;
    return {
      lead,
      messages: waiting,
      sent,
      warm: warm.get(lead.id) ?? [],
      isNew: added === today,
      added,
      state,
      drafting: !!lead.draftRequestedAt && !FINISHED.includes(lead.outreachStatus),
      status: statusOf(lead, state, waiting, sent, today, tz),
      lists: lists.get(lead.id)!,
      skipped:
        sent.length || FINISHED.includes(lead.outreachStatus)
          ? []
          : [...new Set(mine.filter((m) => m.status === "rejected").map((m) => m.channel))].filter((c) => !waiting.some((m) => m.channel === c)),
      kind: lead.reasonKind ?? signalOf(lead.reason),
      looking: beingLookedUp(lead, now),
    };
  });
  return {
    user: user!,
    today,
    rows,
    counts,
    newToday: rows.filter((r) => r.isNew).length,
    gmailConnected: await isConnected(db, userId),
    connections: await connectionCount(db, userId),
    search: await searchView(db, userId, now),
    /** The client list the leads are compared with, for the line above them. */
    clients: (await clientList(db, userId)).map((c) => ({ company: c.company, relation: c.relation })),
    /** Leads that still need their company described. The page asks for it once when it opens. */
    undescribed: rows.filter((r) => !r.lead.companyProfile && !r.lead.companyCheckedAt && !r.looking && r.lead.outreachStatus !== "rejected").length,
  };
}

/**
 * Outreach AI (/outreach): every lead the user has, whatever its status, with its waiting drafts, what was already
 * sent, and the user's own LinkedIn connections at that company. Every query filters by user_id.
 */
import { and, asc, desc, eq, inArray, isNull, ne, or } from "drizzle-orm";
import type { Db } from "@/db";
import { events, leads, messages, researchRuns, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { isConnected } from "@/lib/google/tokens";
import { isAway } from "@/lib/ooo";
import { lacksHeadline } from "@/lib/services/client-match";
import { clientList, matchKey } from "@/lib/services/clients";
import { signalOf, type Signal } from "@/lib/signals";
import { CLAIM_MINUTES } from "@/lib/services/company-profile";
import { connectionCount, connectionsAtLeads, type WarmConnection } from "@/lib/services/connections";
import { firstName } from "@/lib/text";
import { localParts } from "@/lib/today";
import type { ClientMatch } from "@/lib/types";

type Lead = typeof leads.$inferSelect;
type Message = typeof messages.$inferSelect;

/**
 * The lists the user can switch between. A lead can be in more than one, for example a good fit already contacted.
 * "todo": it needs a verdict or an answer, or it has a draft to review, a message to send by hand or a draft that failed.
 * A lead whose first drafts are being written is not on it yet: there is nothing for the user to do in that minute.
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
  /** What there is to do in the drafts panel. "next": its drafts are about to be written. "idle": nothing for now. */
  state: "ready" | "writing" | "next" | "failed" | "not_drafted" | "approved" | "idle";
  /** A draft is being written, perhaps next to one that is already waiting. */
  drafting: boolean;
  /** What to do next, starting with the action, or where the lead stands. Null when the user's verdict says it all. */
  status: string | null;
  /** The status is something for the user to do. */
  act: boolean;
  /** Day the person replied, yyyy-mm-dd where the user is, and whether the user has said they answered. */
  reply: { on: string | null; answered: boolean } | null;
  /** The app may not see a reply from this person, so the page asks for it. */
  askReply: boolean;
  /** Found by the search that is running now, or that has just ended. */
  fresh: boolean;
  /** Why it suits the user. Null until it is compared, and once the client it names has changed on the list. */
  match: ClientMatch | null;
  lists: LeadList[];
  /** Channels whose first message the user chose not to send, while that can still be undone. */
  skipped: Message["channel"][];
  /** The kind of news the lead was picked for. Null when it fits none. */
  kind: Signal | null;
  /** What the company does, or how the lead compares with the client list, is being worked out right now. */
  looking: boolean;
};

/** The search for leads: the one running now, or the last one if it just ended. */
export type SearchView = {
  runId: string;
  running: boolean;
  found: number;
  target: number;
  startedAt: string;
  /** Why it ended early, or found nothing. Technical text, never shown. */
  note: string | null;
  /** The same in words for the user. Null when it found all it was asked for. */
  why: string | null;
  /** It stopped because of a fault on our side, so changing the profile would not help. */
  broke: boolean;
};

/** Leads loaded at once. The page says so when there are more. */
export const LEADS_SHOWN = 200;

const FINISHED: Lead["outreachStatus"][] = ["replied", "closed", "rejected"];
const CONTACTED: Lead["outreachStatus"][] = ["sent", "follow_up_needed", "replied", "closed"];
const UNDECIDED: Lead["outreachStatus"][] = ["not_contacted", "drafted"];

type Standing = Pick<Lead, "fitFeedback" | "outreachStatus" | "lastOutreachAt" | "draftError" | "draftRequestedAt" | "oooUntil">;
/** What is known about a lead besides its row. */
type Around = {
  /** A draft to review, or an approved message the user sends by hand. */
  waiting: boolean;
  /** The user said they answered the reply. */
  answered: boolean;
  /** Its drafts are about to be written, by the search that is running. */
  comesNext: boolean;
};

export function listsFor(l: Standing, around: Around, today: string): LeadList[] {
  const bad = l.fitFeedback === "bad" || l.outreachStatus === "rejected";
  const good = !bad && l.fitFeedback === "good";
  const contacted = !!l.lastOutreachAt || CONTACTED.includes(l.outreachStatus);
  const undecided = !good && !contacted && UNDECIDED.includes(l.outreachStatus);
  const undrafted = l.outreachStatus === "not_contacted" || l.outreachStatus === "follow_up_needed";
  const writing = !!l.draftRequestedAt || around.comesNext;
  const mine = around.waiting || (!writing && (undecided || undrafted || !!l.draftError));
  const open = !FINISHED.includes(l.outreachStatus) && !isAway(l.oooUntil, today) && mine;
  const todo = !bad && (open || (l.outreachStatus === "replied" && !around.answered));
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

/** Why a search ended with fewer leads than asked, in plain words. The stored text is written for the logs. */
export function whyItEnded(run: { status: string; found: number; target: number; note: string | null }): string | null {
  if (run.found >= run.target) return null;
  const note = run.note ?? "";
  const others = run.found ? "The other companies" : "The companies";
  const more = run.found ? "It found more companies" : "It found companies";
  if (run.status === "failed" || run.status === "queued" || run.status === "running") return "Something went wrong on our side and the search stopped early. Try again in a few minutes.";
  if (/is already a lead/i.test(note)) return `${others} it found are already on this page.`;
  if (/is excluded/i.test(note)) return `${others} it found are your clients, or companies you asked to leave out.`;
  if (/linkedin profile/i.test(note)) return `${more}, but no LinkedIn profile for the right person there.`;
  if (/reachable source|was a guess|usable website/i.test(note)) return `${more}, but no news about them with a source you can open.`;
  if (/failed validation/i.test(note)) return `${others} it looked at had no recent news with a source, or no right person to write to.`;
  if (run.status === "stopped_cost_cap") return "It reached the spending limit for one search.";
  return `No ${run.found ? "other " : ""}company with recent news fits who you are looking for.`;
}

export async function searchView(db: Db, userId: string, now: Date): Promise<SearchView | null> {
  const run = await db.query.researchRuns.findFirst({ where: eq(researchRuns.userId, userId), orderBy: desc(researchRuns.createdAt) });
  if (!run) return null;
  const since = (d: Date) => (now.getTime() - d.getTime()) / 60_000;
  const open = run.status === "queued" || run.status === "running";
  const running = open && since(run.createdAt) < SEARCH_MINUTES;
  const ended = run.finishedAt ?? new Date(run.createdAt.getTime() + SEARCH_MINUTES * 60_000);
  if (!running && since(ended) > JUST_ENDED_MINUTES) return null;
  const { leadsCompleted: found, leadTarget: target } = run;
  const note = running ? null : run.error;
  const why = running ? null : whyItEnded({ status: run.status, found, target, note });
  return { runId: run.id, running, found, target, startedAt: run.createdAt.toISOString(), note, why, broke: !running && !!why && (open || run.status === "failed") };
}

/** A company that was just described is compared with the client list next, in the same job. */
const COMPARE_MINUTES = 3;

const within = (d: Date | null, minutes: number, now: Date) => !!d && d.getTime() > now.getTime() - minutes * 60_000;
const claimed = (l: Lead, now: Date) => within(l.companyRequestedAt, CLAIM_MINUTES, now);

/** True while the company is being looked up, or compared with the client list. */
function beingLookedUp(l: Lead, o: { now: Date; fresh: boolean; compared: boolean }) {
  if (l.outreachStatus === "rejected") return false;
  const describing = !l.companyProfile && (claimed(l, o.now) || (o.fresh && !l.companyCheckedAt));
  return describing || (!o.compared && (o.fresh || within(l.companyCheckedAt, COMPARE_MINUTES, o.now)));
}

type Clients = Awaited<ReturnType<typeof clientList>>;

/** The stored match, unless the client it names has left the list or now stands differently to the user. */
function matchOf(l: Lead, clients: Clients): ClientMatch | null {
  const m = l.clientMatch;
  if (!m || !m.client) return m;
  return clients.some((c) => c.company === m.client && c.relation === m.relation) ? m : null;
}

const shortDate = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

/** An approved message the user marks as sent themselves: a LinkedIn note, or an email the app cannot see leave Gmail. */
const byHand = (m: Message, gmail: boolean) => m.status === "approved" && (!m.gmailDraftId || !gmail);

/** Whether a reply could arrive where the app does not see it: on LinkedIn, or to an email it cannot follow in Gmail. */
const mayMissReply = (lead: Lead, sent: Message[], gmail: boolean) =>
  sent.length > 0 && !["replied", "rejected"].includes(lead.outreachStatus) && lead.fitFeedback !== "bad" && sent.some((m) => !m.gmailThreadId || !gmail);

function stateOf(lead: Lead, waiting: Message[], comesNext: boolean): LeadRow["state"] {
  if (FINISHED.includes(lead.outreachStatus)) return "idle";
  // Messages that are there always show. A draft being written, or one that failed, is noted next to them.
  if (waiting.some((m) => m.status !== "approved")) return "ready";
  if (waiting.length) return "approved";
  if (lead.draftRequestedAt) return "writing";
  if (lead.draftError) return "failed";
  if (comesNext) return "next";
  return lead.outreachStatus === "not_contacted" || lead.outreachStatus === "follow_up_needed" ? "not_drafted" : "idle";
}

type Status = Pick<LeadRow, "status" | "act">;
const act = (status: string): Status => ({ status, act: true });
const rest = (status: string | null): Status => ({ status, act: false });

/** What to do next with the lead. When there is nothing to do, where it stands. */
function statusOf(r: Pick<LeadRow, "lead" | "state" | "messages" | "sent" | "reply" | "lists" | "askReply">, today: string, tz: string, gmail: boolean): Status {
  const { lead, state, messages: waiting } = r;
  if (r.lists.includes("bad")) return rest(null);
  if (r.reply) return r.reply.answered ? rest("You answered") : act(`Answer ${firstName(lead.stakeholderName) || lead.company}`);
  if (lead.outreachStatus === "closed") return rest(r.askReply ? "Closed" : "Closed, no reply");
  if (isAway(lead.oooUntil, today)) return rest(`Away until ${shortDate(lead.oooUntil!)}`);
  if (state === "writing") return rest("Writing drafts");
  if (state === "next") return rest("Drafts come next");
  if (lead.draftError && !lead.draftRequestedAt) return act("Try the draft again");
  if (state === "ready") {
    if (waiting.some((m) => m.stepNumber > 0)) return act("Review follow up");
    const n = waiting.filter((m) => m.status !== "approved").length;
    return act(`Review ${n} ${n === 1 ? "draft" : "drafts"}`);
  }
  if (state === "approved") {
    const mine = waiting.filter((m) => byHand(m, gmail));
    if (!mine.length) return rest("In Gmail drafts");
    if (mine.length > 1) return act(`Send ${mine.length} messages`);
    return act(mine[0]!.channel === "linkedin" ? "Send on LinkedIn" : "Send the email");
  }
  if (state === "not_drafted") return act(lead.outreachStatus === "follow_up_needed" ? "Write follow up" : "Write drafts");
  if (r.lists.includes("todo")) return act("Say if it fits");
  const last = r.sent.reduce<Date | null>((at, m) => (m.sentAt && (!at || m.sentAt > at) ? m.sentAt : at), lead.lastOutreachAt);
  return rest(last ? `Sent ${shortDate(localParts(last, tz).date)}` : "No drafts left");
}

/** Replies come first, then messages to send, drafts to review, leads without drafts, leads that only need a verdict, and the rest. */
function turnOf(r: Pick<LeadRow, "lists" | "reply" | "state">): number {
  // Drafts being written are up for review in a minute, so they are already in that place.
  if (r.state === "writing" || r.state === "next") return 2;
  if (!r.lists.includes("todo")) return 5;
  if (r.reply) return 0;
  if (r.state === "approved") return 1;
  if (r.state === "ready") return 2;
  return r.state === "idle" ? 4 : 3;
}

/** When each lead replied, and which replies the user has answered. From the audit table: the lead's row only says "replied". */
async function repliesOf(db: Db, userId: string) {
  const rows = await db
    .select({ type: events.type, payload: events.payload, createdAt: events.createdAt })
    .from(events)
    .where(and(eq(events.userId, userId), inArray(events.type, ["reply_detected", "reply_answered"])))
    .orderBy(asc(events.createdAt));
  const at = new Map<string, Date>();
  const answered = new Set<string>();
  for (const e of rows) {
    const id = String(e.payload.leadId);
    if (e.type === "reply_answered") answered.add(id);
    else {
      const when = new Date(String(e.payload.at ?? ""));
      at.set(id, Number.isNaN(when.getTime()) ? e.createdAt : when);
      answered.delete(id);
    }
  }
  return { at, answered };
}

/** The user has answered a reply themselves, so the lead leaves the To do list. */
export async function markAnswered(db: Db, userId: string, leadId: string) {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)), columns: { outreachStatus: true } });
  if (!lead) throw new Error("Lead not found");
  if (lead.outreachStatus !== "replied") throw new Error("This lead has not replied yet");
  await track(db, userId, "reply_answered", { leadId });
}

export async function userView(db: Db, userId: string, opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const tz = user?.timeZone ?? "UTC";
  const today = localParts(now, tz).date;
  // Leads of one run arrive seconds apart; the ID keeps the order steady when two share a time.
  const newestFirst = [desc(leads.createdAt), desc(leads.id)];
  const [search, gmailConnected] = await Promise.all([searchView(db, userId, now), isConnected(db, userId)]);
  const clients = await clientList(db, userId);
  const key = await matchKey(db, userId);
  const isFresh = (l: Pick<Lead, "runId">) => !!search && l.runId === search.runId;
  const comesNext = (l: Pick<Lead, "runId" | "outreachStatus" | "draftError" | "draftRequestedAt">) =>
    !!search?.running && isFresh(l) && l.outreachStatus === "not_contacted" && !l.draftError && !l.draftRequestedAt;
  const standings = await db
    .select({
      id: leads.id,
      runId: leads.runId,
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
        or(inArray(messages.status, ["drafted", "flagged"]), gmailConnected ? and(eq(messages.status, "approved"), isNull(messages.gmailDraftId)) : eq(messages.status, "approved")),
      ),
    );
  const hasWaiting = new Set(waitingRows.map((r) => r.leadId));
  const replies = await repliesOf(db, userId);
  const lists = new Map(
    standings.map((l) => [l.id, listsFor(l, { waiting: hasWaiting.has(l.id), answered: replies.answered.has(l.id), comesNext: comesNext(l) }, today)]),
  );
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

  const rows = found.map((lead): LeadRow => {
    const mine = byLead.get(lead.id) ?? [];
    const sent = mine.filter((m) => m.status === "sent");
    // Nothing is left to approve once a lead has replied, closed or been turned down.
    const waiting = FINISHED.includes(lead.outreachStatus)
      ? []
      : mine.filter((m) => m.status !== "sent" && m.status !== "rejected").sort((a, b) => (a.channel === b.channel ? 0 : a.channel === "email" ? -1 : 1));
    const added = localParts(lead.createdAt, tz).date;
    const fresh = isFresh(lead);
    const match = matchOf(lead, clients);
    const repliedAt = replies.at.get(lead.id);
    const row = {
      lead,
      messages: waiting,
      sent,
      warm: warm.get(lead.id) ?? [],
      isNew: added === today,
      added,
      state: stateOf(lead, waiting, comesNext(lead)),
      drafting: !!lead.draftRequestedAt && !FINISHED.includes(lead.outreachStatus),
      reply: lead.outreachStatus === "replied" ? { on: repliedAt ? localParts(repliedAt, tz).date : null, answered: replies.answered.has(lead.id) } : null,
      askReply: mayMissReply(lead, sent, gmailConnected),
      fresh,
      match,
      lists: lists.get(lead.id)!,
      skipped:
        sent.length || FINISHED.includes(lead.outreachStatus)
          ? []
          : [...new Set(mine.filter((m) => m.status === "rejected").map((m) => m.channel))].filter((c) => !waiting.some((m) => m.channel === c)),
      kind: lead.reasonKind ?? signalOf(lead.reason),
      looking: beingLookedUp(lead, { now, fresh: fresh && !!search?.running, compared: !!match || clients.length === 0 }),
    };
    return { ...row, ...statusOf(row, today, tz, gmailConnected) };
  });
  return {
    user: user!,
    today,
    /** What waits for the user first, then the rest, newest first within each step. */
    rows: rows.toSorted((a, b) => turnOf(a) - turnOf(b)),
    counts,
    newToday: rows.filter((r) => r.isNew).length,
    gmailConnected,
    connections: await connectionCount(db, userId),
    search,
    /** The client list the leads are compared with, for the line above them. */
    clients: clients.map((c) => ({ company: c.company, relation: c.relation })),
    /** Leads that still need their company described or compared with the client list. The page asks when it opens, and as new ones come in. */
    undescribed: rows.filter(
      (r) =>
        r.lead.outreachStatus !== "rejected" &&
        !claimed(r.lead, now) &&
        (r.lead.companyProfile || r.lead.companyCheckedAt ? clients.length > 0 && (r.lead.clientMatch?.key !== key || lacksHeadline(r.lead)) : true),
    ).length,
  };
}

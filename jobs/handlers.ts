/** Plain job handlers. Inngest functions and the in-process runner both call these. */
import { and, eq, isNull } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { leads, users } from "@/db/schema";
import { gate } from "@/lib/gate";
import { getDeps } from "@/lib/deps";
import { getPageReader } from "@/lib/links";
import { claimCompanies, describeCompanies } from "@/lib/services/company-profile";
import { compareLeads, matchWaiting } from "@/lib/services/client-match";
import { buildSetup, readDocument } from "@/lib/services/quick-setup-build";
import { discoverClients } from "@/lib/services/discovery";
import { DRAFTS_AT_ONCE, draftLead, draftLeads, requestDrafts } from "@/lib/services/drafts";
import { createRun, executeRun, type ResearchDeps } from "@/lib/services/research";
import { runDaily } from "@/lib/services/tracking";
import { isWeekend } from "@/lib/today";
import { reasonForLog } from "@/lib/log";

export type JobEvents = {
  "discovery/requested": { userId: string };
  "research/run.requested": { userId: string; runId: string };
  "drafts/requested": { userId: string; leadIds: string[] };
  "daily/user.requested": { userId: string };
  "companies/requested": { userId: string };
  "setup/requested": { userId: string };
  "setup/document.added": { userId: string; documentId: string };
};

/**
 * The research part of the daily job, when the user turned it on. Weekdays only in the user's time zone: Gmail sync,
 * follow ups and the digest still run every day. Returns the run ID or null.
 */
export async function startDailyResearch(db: Db, userId: string, now = new Date()) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.dailyRunEnabled) return null;
  if (isWeekend(now, user.timeZone)) return null;
  try {
    const run = await createRun(db, userId, { trigger: "daily" });
    return run.id;
  } catch (e) {
    console.error(`Daily research for ${userId} not started`, reasonForLog(e));
    return null;
  }
}

/** Leads of a run that have no draft yet and none on the way (user flow step 5). Asked after every wave of the search. */
export async function newLeadsOf(db: Db, userId: string, runId: string): Promise<string[]> {
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.userId, userId), eq(leads.runId, runId), eq(leads.outreachStatus, "not_contacted"), isNull(leads.draftRequestedAt), isNull(leads.draftError)));
  return rows.map((r) => r.id);
}

/** Says what a lead's company does and which client it is like. Does nothing for a lead that is up to date. */
export const compareNew = (db: Db, userId: string) => (leadId: string) => compareLeads(db, userId, [leadId], { readPage: getPageReader() });

/** The same, then the drafts, which use both. */
export async function compareAndDraft(db: Db, userId: string, leadId: string, deps: ResearchDeps) {
  await compareNew(db, userId)(leadId);
  return draftLead(db, userId, leadId, deps);
}

/** Batches one job goes through. What is left waits for the next. */
export const MAX_BATCHES = 12;

/** Runs the search in this process. Each lead is described, compared and drafted as it lands, while the search goes on. */
async function searchAndDraft(db: Db, userId: string, runId: string, deps: ResearchDeps) {
  const drafting = gate(DRAFTS_AT_ONCE);
  let drafted = 0;
  const follow = async (leadIds: string[]) => {
    const ids = await requestDrafts(db, userId, leadIds);
    drafted += (await draftLeads(db, userId, ids, deps, { gate: drafting, before: compareNew(db, userId) })).drafted;
  };
  const going: Promise<void>[] = [];
  const add = (leadIds: string[]) => going.push(follow(leadIds).catch((e) => console.error("Drafting new leads failed", reasonForLog(e))));
  try {
    await executeRun(db, runId, deps, { onStored: compareNew(db, userId), onReady: (leadId) => add([leadId]) });
  } finally {
    // The leads found before a search failed are kept, and get their drafts.
    await Promise.all(going);
    await follow(await newLeadsOf(db, userId, runId));
  }
  return { drafted };
}

export const handlers: { [K in keyof JobEvents]: (data: JobEvents[K]) => Promise<unknown> } = {
  "discovery/requested": async ({ userId }) => {
    const db = await getDb();
    const { google } = await getDeps();
    return discoverClients(db, userId, google);
  },
  "research/run.requested": async ({ userId, runId }) => {
    const drafted = await searchAndDraft(await getDb(), userId, runId, await getDeps());
    // Older leads that were never described, or were compared with an older client list.
    await handlers["companies/requested"]({ userId });
    return drafted;
  },
  "drafts/requested": async ({ userId, leadIds }) => {
    const db = await getDb();
    return draftLeads(db, userId, leadIds, await getDeps(), { before: compareNew(db, userId) });
  },
  "daily/user.requested": async ({ userId }) => {
    const db = await getDb();
    const deps = await getDeps();
    const result = await runDaily(db, userId, deps);
    const runId = await startDailyResearch(db, userId);
    if (runId) await handlers["research/run.requested"]({ userId, runId });
    return result;
  },
  "companies/requested": async ({ userId }) => {
    const db = await getDb();
    const out = { looked: 0, matched: 0 };
    for (let i = 0; i < MAX_BATCHES; i++) {
      const ids = await claimCompanies(db, userId);
      await describeCompanies(db, userId, ids, { readPage: getPageReader() });
      const matched = await matchWaiting(db, userId);
      if (!ids.length && !matched) break;
      out.looked += ids.length;
      out.matched += matched;
    }
    return out;
  },
  "setup/requested": async ({ userId }) => {
    const { google } = await getDeps();
    return buildSetup(await getDb(), userId, { google, readPage: getPageReader() });
  },
  "setup/document.added": async ({ userId, documentId }) => readDocument(await getDb(), userId, documentId),
};

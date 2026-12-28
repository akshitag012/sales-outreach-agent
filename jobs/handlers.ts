/** Plain job handlers. Inngest functions and the in-process runner both call these. */
import { and, eq } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { leads, researchRuns, users } from "@/db/schema";
import { getDeps } from "@/lib/deps";
import { getPageReader } from "@/lib/links";
import { claimCompanies, describeCompanies } from "@/lib/services/company-profile";
import { leadsToMatch, matchLeads } from "@/lib/services/client-match";
import { buildSetup, readDocument } from "@/lib/services/quick-setup-build";
import { discoverClients } from "@/lib/services/discovery";
import { draftLeads, requestDrafts } from "@/lib/services/drafts";
import { createRun, executeRun } from "@/lib/services/research";
import { runDaily } from "@/lib/services/tracking";
import { isWeekend } from "@/lib/today";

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
    console.error(`Daily research for ${userId} not started`, (e as Error).message);
    return null;
  }
}

/** After a run, every new lead gets a draft (user flow step 5). */
export async function queueDraftsForRun(db: Db, runId: string) {
  const run = await db.query.researchRuns.findFirst({ where: eq(researchRuns.id, runId) });
  if (!run) return { userId: "", leadIds: [] as string[] };
  const rows = await db
    .select({ id: leads.id })
    .from(leads)
    .where(and(eq(leads.userId, run.userId), eq(leads.runId, runId), eq(leads.outreachStatus, "not_contacted")));
  const leadIds = await requestDrafts(db, run.userId, rows.map((r) => r.id));
  return { userId: run.userId, leadIds };
}

export const handlers: { [K in keyof JobEvents]: (data: JobEvents[K]) => Promise<unknown> } = {
  "discovery/requested": async ({ userId }) => {
    const db = await getDb();
    const { google } = await getDeps();
    return discoverClients(db, userId, google);
  },
  "research/run.requested": async ({ runId }) => {
    const db = await getDb();
    const deps = await getDeps();
    await executeRun(db, runId, deps);
    const { userId, leadIds } = await queueDraftsForRun(db, runId);
    const drafted = await draftLeads(db, userId, leadIds, deps);
    if (userId) await handlers["companies/requested"]({ userId });
    return drafted;
  },
  "drafts/requested": async ({ userId, leadIds }) => {
    const db = await getDb();
    return draftLeads(db, userId, leadIds, await getDeps());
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
    const ids = await claimCompanies(db, userId);
    await describeCompanies(db, userId, ids, { readPage: getPageReader() });
    const toMatch = await leadsToMatch(db, userId);
    await matchLeads(db, userId, toMatch);
    return { looked: ids.length, matched: toMatch.length };
  },
  "setup/requested": async ({ userId }) => {
    const { google } = await getDeps();
    return buildSetup(await getDb(), userId, { google, readPage: getPageReader() });
  },
  "setup/document.added": async ({ userId, documentId }) => readDocument(await getDb(), userId, documentId),
};

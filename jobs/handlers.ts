/** Plain job handlers. Inngest functions and the in-process runner both call these. */
import { and, eq } from "drizzle-orm";
import { getDb, type Db } from "@/db";
import { leads, researchRuns } from "@/db/schema";
import { getDeps } from "@/lib/deps";
import { discoverClients } from "@/lib/services/discovery";
import { draftLeads, requestDrafts } from "@/lib/services/drafts";
import { executeRun } from "@/lib/services/research";

export type JobEvents = {
  "discovery/requested": { userId: string };
  "research/run.requested": { userId: string; runId: string };
  "drafts/requested": { userId: string; leadIds: string[] };
};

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
    return draftLeads(db, userId, leadIds, deps);
  },
  "drafts/requested": async ({ userId, leadIds }) => {
    const db = await getDb();
    return draftLeads(db, userId, leadIds, await getDeps());
  },
};

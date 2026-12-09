/** Plain job handlers. Inngest functions and the in-process runner both call these. */
import { getDb } from "@/db";
import { getDeps } from "@/lib/deps";
import { discoverClients } from "@/lib/services/discovery";
import { executeRun } from "@/lib/services/research";

export type JobEvents = {
  "discovery/requested": { userId: string };
  "research/run.requested": { userId: string; runId: string };
};

export const handlers: { [K in keyof JobEvents]: (data: JobEvents[K]) => Promise<unknown> } = {
  "discovery/requested": async ({ userId }) => {
    const db = await getDb();
    const { google } = await getDeps();
    return discoverClients(db, userId, google);
  },
  "research/run.requested": async ({ runId }) => {
    const db = await getDb();
    return executeRun(db, runId, await getDeps());
  },
};

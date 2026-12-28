/** How many searches the user can still start, so a page can say so before they press the button. */
import { and, asc, eq, gte } from "drizzle-orm";
import type { Db } from "@/db";
import { researchRuns } from "@/db/schema";
import { RUNS_PER_DAY } from "@/lib/services/research";

const DAY_MS = 86_400_000;

/** `at`: when the next search can start. Null while there are searches left. Counts as createRun does. */
export async function searchesLeft(db: Db, userId: string, now = new Date()): Promise<{ left: number; at: Date | null }> {
  const runs = await db
    .select({ createdAt: researchRuns.createdAt })
    .from(researchRuns)
    .where(and(eq(researchRuns.userId, userId), gte(researchRuns.createdAt, new Date(now.getTime() - DAY_MS))))
    .orderBy(asc(researchRuns.createdAt));
  const left = Math.max(0, RUNS_PER_DAY - runs.length);
  return { left, at: left ? null : new Date(runs[runs.length - RUNS_PER_DAY]!.createdAt.getTime() + DAY_MS) };
}

/**
 * Keeps a research run under its cost cap. A model call's price is only known once it ends, so the run sets money
 * aside for the next lead and does not start it unless the whole lead should fit.
 */
import { and, eq, sql } from "drizzle-orm";
import type { Db } from "@/db";
import { llmCalls } from "@/db/schema";
import { modelFor } from "@/lib/llm";

const STEPS = ["lead_research", "linkedin_lookup", "person_profile"] as const;
type Step = (typeof STEPS)[number];
export type Reserve = Record<Step, number> & { lead: number };

/** High cost of one call in USD, from live runs on 14 and 17 Dec 2026. Used until the run has its own figures. */
const FIRST: Record<"openrouter" | "haiku" | "claude", Record<Step, number>> = {
  openrouter: { lead_research: 0.1, linkedin_lookup: 0.02, person_profile: 0.05 },
  haiku: { lead_research: 0.2, linkedin_lookup: 0.03, person_profile: 0.1 },
  claude: { lead_research: 0.45, linkedin_lookup: 0.03, person_profile: 0.15 },
};
/** Calls of a step to see before trusting the run's own maximum over the first estimate. */
const ENOUGH = 3;
const MARGIN = 1.25;

export async function reserveFor(db: Db, userId: string, runId: string): Promise<Reserve> {
  const seen = await db
    .select({ step: llmCalls.step, n: sql<number>`count(*)::int`, max: sql<number>`max(${llmCalls.costUsd})::float8` })
    .from(llmCalls)
    .where(and(eq(llmCalls.userId, userId), eq(llmCalls.runId, runId)))
    .groupBy(llmCalls.step);
  const cost = (step: Step) => {
    const { provider, model } = modelFor("sonnet", step);
    const first = FIRST[provider === "openrouter" ? "openrouter" : model.includes("haiku") ? "haiku" : "claude"][step];
    const s = seen.find((x) => x.step === step);
    if (!s) return first;
    return s.n >= ENOUGH ? s.max * MARGIN : Math.max(first, s.max * MARGIN);
  };
  const r = Object.fromEntries(STEPS.map((x) => [x, cost(x)])) as Record<Step, number>;
  return { ...r, lead: r.lead_research + r.linkedin_lookup + r.person_profile };
}

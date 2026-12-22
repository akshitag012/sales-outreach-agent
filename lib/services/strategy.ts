import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { sequenceSteps } from "@/db/schema";
import { track } from "@/lib/analytics";

/** V4 defaults, in days after the first outreach: social proof on day 3, a new value proposition on day 7, top objections on day 14. */
export const DEFAULT_STEPS = [
  { stepNumber: 1, delayDays: 3, purpose: "Share social proof: a short example of a similar client and the result they got." },
  { stepNumber: 2, delayDays: 7, purpose: "Offer a new value proposition: a different benefit from the first email." },
  { stepNumber: 3, delayDays: 14, purpose: "Address the top objections, such as price or effort on their side, and make the ask easy." },
];

export const StrategySchema = z
  .array(
    z.object({
      stepNumber: z.number().int().min(1).max(3),
      purpose: z.string().trim().min(5).max(500),
      delayDays: z.number().int().min(1).max(90),
    }),
  )
  .length(3)
  .refine((s) => s.map((x) => x.stepNumber).sort().join() === "1,2,3", "Steps must be 1, 2 and 3")
  .refine((s) => {
    const days = [...s].sort((a, b) => a.stepNumber - b.stepNumber).map((x) => x.delayDays);
    return days[0]! < days[1]! && days[1]! < days[2]!;
  }, "Each follow up must come later than the one before it");

export type Strategy = z.infer<typeof StrategySchema>;

export async function getStrategy(db: Db, userId: string) {
  return db.query.sequenceSteps.findMany({ where: eq(sequenceSteps.userId, userId), orderBy: asc(sequenceSteps.stepNumber) });
}

/** The saved strategy, or the defaults when the user has not saved one. */
export async function getStrategyOrDefault(db: Db, userId: string): Promise<Strategy> {
  const rows = await getStrategy(db, userId);
  return rows.length === 3 ? rows.map(({ stepNumber, purpose, delayDays }) => ({ stepNumber, purpose, delayDays })) : DEFAULT_STEPS;
}

export async function saveStrategy(db: Db, userId: string, input: Strategy) {
  const steps = StrategySchema.parse(input);
  await db.transaction(async (tx) => {
    await tx.delete(sequenceSteps).where(eq(sequenceSteps.userId, userId));
    await tx.insert(sequenceSteps).values(steps.map((s) => ({ ...s, userId })));
  });
  await track(db, userId, "strategy_saved", { delays: steps.map((s) => s.delayDays) });
  return getStrategy(db, userId);
}

import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { icpVersions } from "@/db/schema";
import { isConnected } from "@/lib/google/tokens";

export type SetupStep = { key: string; label: string; href: string; done: boolean };

/** The onboarding checklist on the home page. Later milestones add steps. */
export async function setupSteps(db: Db, userId: string): Promise<SetupStep[]> {
  const [connected, icp] = await Promise.all([
    isConnected(db, userId),
    db.query.icpVersions.findFirst({
      where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)),
    }),
  ]);
  return [
    { key: "connect", label: "Connect Gmail and Calendar", href: "/connect", done: connected },
    { key: "icp", label: "Confirm your ideal customer profile", href: "/icp", done: !!icp },
  ];
}

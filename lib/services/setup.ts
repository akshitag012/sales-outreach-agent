import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { icpVersions, leads, sequenceSteps, voiceProfiles } from "@/db/schema";
import { isConnected } from "@/lib/google/tokens";

export type SetupStep = { key: string; label: string; href: string; done: boolean };

/** The onboarding checklist on the home page. Later milestones add steps. */
export async function setupSteps(db: Db, userId: string): Promise<SetupStep[]> {
  const [connected, icp, voice, steps, lead] = await Promise.all([
    isConnected(db, userId),
    db.query.icpVersions.findFirst({
      where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)),
    }),
    db.query.voiceProfiles.findFirst({ where: eq(voiceProfiles.userId, userId) }),
    db.query.sequenceSteps.findMany({ where: eq(sequenceSteps.userId, userId) }),
    db.query.leads.findFirst({ where: eq(leads.userId, userId) }),
  ]);
  return [
    { key: "connect", label: "Connect Gmail and Calendar", href: "/connect", done: connected },
    { key: "icp", label: "Confirm your ideal customer profile", href: "/icp", done: !!icp },
    { key: "voice", label: "Set your voice", href: "/voice", done: !!voice },
    { key: "strategy", label: "Choose your follow up strategy", href: "/strategy", done: steps.length === 3 },
    { key: "leads", label: "Find your first leads", href: "/leads", done: !!lead },
  ];
}

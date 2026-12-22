import { and, eq, isNotNull } from "drizzle-orm";
import type { Db } from "@/db";
import { icpVersions, leads, messages, sequenceSteps, users, voiceProfiles } from "@/db/schema";
import { isConnected } from "@/lib/google/tokens";

export type SetupStep = { key: string; label: string; why: string; href: string; done: boolean };

/** The onboarding checklist on the home page. Later milestones add steps. */
export async function setupSteps(db: Db, userId: string): Promise<SetupStep[]> {
  const [user, connected, icp, voice, steps, lead, approved] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    isConnected(db, userId),
    db.query.icpVersions.findFirst({
      where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)),
    }),
    db.query.voiceProfiles.findFirst({ where: eq(voiceProfiles.userId, userId) }),
    db.query.sequenceSteps.findMany({ where: eq(sequenceSteps.userId, userId) }),
    db.query.leads.findFirst({ where: eq(leads.userId, userId) }),
    db.query.messages.findFirst({ where: and(eq(messages.userId, userId), isNotNull(messages.approvedAt)) }),
  ]);
  return [
    {
      key: "connect",
      label: "Connect Gmail and Calendar",
      why: "The app learns who your clients are from your mail and meetings, and saves approved emails as Gmail drafts.",
      href: "/connect",
      done: connected,
    },
    {
      key: "sender",
      label: "Add the name your drafts sign off with",
      why: "Every draft ends with this name.",
      href: "/settings#sender",
      done: !!user?.name?.trim(),
    },
    {
      key: "icp",
      label: "Confirm your ideal customer profile",
      why: "Find your clients in your mail, then check the profile of who to look for next.",
      href: "/icp",
      done: !!icp,
    },
    { key: "voice", label: "Set your voice", why: "Drafts are written to sound like you.", href: "/voice", done: !!voice },
    {
      key: "strategy",
      label: "Choose your follow up strategy",
      why: "Pick what each follow up says and on which day it goes.",
      href: "/strategy",
      done: steps.length === 3,
    },
    { key: "leads", label: "Find your first leads", why: "Start a research run for companies that fit your profile.", href: "/leads", done: !!lead },
    {
      key: "drafts",
      label: "Approve your first draft",
      why: "Read a draft, edit it if needed, and approve it to save it in Gmail.",
      href: "/drafts",
      done: !!approved,
    },
  ];
}

/** The path a step lives on, without its anchor. */
export function stepPath(step: Pick<SetupStep, "href">) {
  return step.href.split("#")[0]!.split("?")[0]!;
}

/**
 * Read helpers. Every query filters by user_id, including lookups by row id,
 * so one user can never read another user's rows (tests/unit/cross-user.test.ts).
 */
import { and, desc, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { icpVersions, leads, messages, researchRuns } from "@/db/schema";

export function listLeads(db: Db, userId: string) {
  return db.query.leads.findMany({
    where: eq(leads.userId, userId),
    orderBy: desc(leads.createdAt),
  });
}

export function getLead(db: Db, userId: string, leadId: string) {
  return db.query.leads.findFirst({
    where: and(eq(leads.userId, userId), eq(leads.id, leadId)),
  });
}

export function listMessages(db: Db, userId: string) {
  return db.query.messages.findMany({
    where: eq(messages.userId, userId),
    orderBy: desc(messages.createdAt),
  });
}

export function getMessage(db: Db, userId: string, messageId: string) {
  return db.query.messages.findFirst({
    where: and(eq(messages.userId, userId), eq(messages.id, messageId)),
  });
}

export function getCurrentIcp(db: Db, userId: string) {
  return db.query.icpVersions.findFirst({
    where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)),
  });
}

export function getIcpVersion(db: Db, userId: string, versionId: string) {
  return db.query.icpVersions.findFirst({
    where: and(eq(icpVersions.userId, userId), eq(icpVersions.id, versionId)),
  });
}

export function getRun(db: Db, userId: string, runId: string) {
  return db.query.researchRuns.findFirst({
    where: and(eq(researchRuns.userId, userId), eq(researchRuns.id, runId)),
  });
}

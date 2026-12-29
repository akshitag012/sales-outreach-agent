import { eq } from "drizzle-orm";
import { createPgliteDb, type Db } from "@/db";
import * as s from "@/db/schema";
import { encrypt } from "@/lib/crypto";

export async function testDb(): Promise<Db> {
  return createPgliteDb();
}

export async function createUser(db: Db, email: string) {
  const [u] = await db.insert(s.users).values({ email }).returning();
  return u!;
}

/** Inserts at least one row in every user-owned table for this user. */
export async function seedUserGraph(db: Db, userId: string) {
  await db.insert(s.googleConnections).values({
    userId,
    scopes: "gmail.readonly",
    accessTokenEnc: encrypt(`access-${userId}`),
    refreshTokenEnc: encrypt(`refresh-${userId}`),
  });
  const [client] = await db
    .insert(s.clients)
    .values({ userId, company: "Acme", evidenceType: "invoice", evidenceRef: "msg-1" })
    .returning();
  const [icp] = await db
    .insert(s.icpVersions)
    .values({
      userId,
      version: 1,
      isCurrent: true,
      source: "discovery",
      sections: {
        whoWeSellTo: [{ text: "Mid-size firms", evidence: { type: "client", ref: client!.id } }],
        moreLikeThis: [],
        whyNowSignals: [],
        whoToContact: [],
        exclusions: [],
        fitScoreRule: [],
      },
    })
    .returning();
  await db.insert(s.quickSetups).values({ userId, company: "Acme", notes: "We work with Acme" });
  await db.insert(s.setupDocuments).values({ userId, name: "Proposal.docx", kind: "word", sizeBytes: 10, text: "A proposal for Acme" });
  await db.insert(s.voiceProfiles).values({ userId, mode: "hook", hookText: "A quiz" });
  await db.insert(s.sequenceSteps).values({ userId, stepNumber: 1, purpose: "Social proof", delayDays: 3 });
  const [run] = await db
    .insert(s.researchRuns)
    .values({ userId, icpVersionId: icp!.id })
    .returning();
  const [lead] = await db
    .insert(s.leads)
    .values({ userId, runId: run!.id, company: `Lead co ${userId.slice(0, 4)}` })
    .returning();
  await db.insert(s.evidence).values({ userId, leadId: lead!.id, url: "https://example.com", kind: "reason" });
  const [msg] = await db
    .insert(s.messages)
    .values({ userId, leadId: lead!.id, channel: "email", generatedText: "Hi" })
    .returning();
  await db.insert(s.feedbackNotes).values({ userId, messageId: msg!.id, text: "Shorter" });
  await db.insert(s.connections).values({ userId, fullName: "Priya Nair", company: "Acme", companyKey: "acme" });
  await db.insert(s.llmCalls).values({ userId, runId: run!.id, step: "research", model: "m", promptVersion: "v1" });
  await db.insert(s.events).values({ userId, type: "test" });
  await db.insert(s.clientLinks).values({ userId, slug: `acme-${userId}`, passwordHash: "not a hash" });
  return { client: client!, icp: icp!, run: run!, lead: lead!, message: msg! };
}

import { fixtureGoogle } from "@/lib/google/fixture";
import { saveConnection } from "@/lib/google/tokens";

/** Creates a user with a fixture Google connection. The email picks the fixture mailbox. */
export async function connectedUser(db: Db, email: string) {
  const user = await createUser(db, email);
  const google = fixtureGoogle();
  const tokens = await google.exchangeCode(`fixture-code:${email}`, "http://localhost/cb");
  await saveConnection(db, user.id, tokens, email);
  return { user, google };
}

import { discoverClients } from "@/lib/services/discovery";
import { draftIcp, saveIcp } from "@/lib/services/icp";

/** A connected user with discovered clients and a saved ICP (version 1). */
export async function userWithIcp(db: Db, email = "founder@acme.test") {
  const { user, google } = await connectedUser(db, email);
  await discoverClients(db, user.id, google);
  const draft = await draftIcp(db, user.id);
  const icp = await saveIcp(db, user.id, { sections: draft.sections, gapQuestions: [], source: "discovery" });
  // The acceptance tests were written for 10 leads a run; the app default is 5 since the Dec 2026 cost review.
  const [withTarget] = await db.update(s.users).set({ leadTarget: 10 }).where(eq(s.users.id, user.id)).returning();
  return { user: withTarget!, google, icp };
}

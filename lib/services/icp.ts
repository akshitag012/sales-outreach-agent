import { and, asc, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients, icpVersions, users } from "@/db/schema";
import { runStep } from "@/lib/anthropic";
import { track } from "@/lib/analytics";
import { domainOf } from "@/lib/domains";
import {
  GapQuestionSchema,
  IcpSectionsSchema,
  type GapQuestion,
  type IcpLine,
  type IcpSections,
} from "@/lib/types";
import { icpDraftPrompt } from "@/prompts/icp-draft";

/** I5: below this many clients the app shows the questionnaire instead of drafting. */
export const MIN_CLIENTS_FOR_DRAFT = 5;
export const MAX_GAP_QUESTIONS = 5;

export const SECTION_KEYS = [
  "whoWeSellTo",
  "moreLikeThis",
  "whyNowSignals",
  "whoToContact",
  "exclusions",
  "fitScoreRule",
] as const satisfies readonly (keyof IcpSections)[];

export function emptySections(): IcpSections {
  return { whoWeSellTo: [], moreLikeThis: [], whyNowSignals: [], whoToContact: [], exclusions: [], fitScoreRule: [] };
}

export function listClients(db: Db, userId: string) {
  return db.query.clients.findMany({ where: eq(clients.userId, userId), orderBy: asc(clients.company) });
}

/** I2: the user removes (or restores) a client before the ICP is drafted. */
export async function setClientKept(db: Db, userId: string, clientId: string, kept: boolean) {
  await db.update(clients).set({ kept }).where(and(eq(clients.userId, userId), eq(clients.id, clientId)));
}

export function getDraft(db: Db, userId: string) {
  return db.query.icpVersions.findFirst({
    where: and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")),
  });
}

export function listVersions(db: Db, userId: string) {
  return db.query.icpVersions.findMany({
    where: and(eq(icpVersions.userId, userId), eq(icpVersions.status, "saved")),
    orderBy: desc(icpVersions.version),
  });
}

/** I4 guardrail: evidence must point at a kept client or an answered question, otherwise it is a guess. */
export function sanitizeEvidence(
  sections: IcpSections,
  clientIds: Map<string, string>,
  answerIds: Set<string>,
): IcpSections {
  const fix = <T extends IcpLine>(line: T): T => {
    const e = line.evidence;
    if (e.type === "client" && (!e.ref || !clientIds.has(e.ref))) return { ...line, evidence: { type: "guess" } };
    if (e.type === "client") return { ...line, evidence: { ...e, label: clientIds.get(e.ref!) } };
    if (e.type === "answer" && e.ref && !answerIds.has(e.ref)) return { ...line, evidence: { type: "guess" } };
    return line;
  };
  return {
    whoWeSellTo: sections.whoWeSellTo.map(fix),
    moreLikeThis: sections.moreLikeThis.slice(0, 50).map(fix),
    whyNowSignals: sections.whyNowSignals.map(fix),
    whoToContact: sections.whoToContact.map(fix),
    exclusions: sections.exclusions.map(fix),
    fitScoreRule: sections.fitScoreRule.map(fix),
  };
}

const DraftSchema = z.object({
  sections: IcpSectionsSchema,
  gapQuestions: z.array(GapQuestionSchema.omit({ answer: true })).default([]),
});

/** I3, I4, I5: drafts the six sections from kept clients and the user's answers. */
export async function draftIcp(db: Db, userId: string, answers: GapQuestion[] = []) {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new Error("User not found");
  const kept = (await listClients(db, userId)).filter((c) => c.kept);
  if (kept.length < MIN_CLIENTS_FOR_DRAFT) {
    throw new Error(`At least ${MIN_CLIENTS_FOR_DRAFT} clients are needed to draft an ICP`);
  }
  const answered = answers.filter((a) => a.answer?.trim());
  const { data } = await runStep(db, {
    userId,
    prompt: icpDraftPrompt,
    vars: {
      userDomain: domainOf(user.email),
      clients: kept.map((c) => ({ id: c.id, company: c.company, domain: c.domain, evidenceType: c.evidenceType, note: c.evidenceNote })),
      answers: answered.map((a) => ({ id: a.id, question: a.question, answer: a.answer! })),
    },
    schema: DraftSchema,
    tier: "sonnet",
  });
  const sections = sanitizeEvidence(
    data.sections,
    new Map(kept.map((c) => [c.id, c.company])),
    new Set(answered.map((a) => a.id)),
  );
  // Keep the answered questions and add new ones, up to 5 in total.
  const gapQuestions: GapQuestion[] = [...answered, ...data.gapQuestions].slice(0, MAX_GAP_QUESTIONS);
  await db.delete(icpVersions).where(and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")));
  const [row] = await db
    .insert(icpVersions)
    .values({ userId, version: 0, status: "draft", source: "discovery", sections, gapQuestions, isCurrent: false })
    .returning();
  return row!;
}

function lineKeys(s: IcpSections) {
  const keys = new Set<string>();
  for (const k of SECTION_KEYS) {
    for (const l of s[k]) {
      // JSONB reorders keys, so compare sorted entries.
      const fields = Object.entries(l)
        .filter(([f]) => f !== "evidence")
        .sort(([a], [b]) => a.localeCompare(b));
      keys.add(`${k}:${JSON.stringify(fields)}`);
    }
  }
  return keys;
}

/** Number of lines added, removed or changed between two versions. */
export function countEditedLines(before: IcpSections | null, after: IcpSections) {
  if (!before) return SECTION_KEYS.reduce((n, k) => n + after[k].length, 0);
  const a = lineKeys(before);
  const b = lineKeys(after);
  let n = 0;
  for (const k of b) if (!a.has(k)) n++;
  for (const k of a) if (!b.has(k)) n++;
  return n;
}

export const SaveIcpSchema = z.object({
  sections: IcpSectionsSchema,
  gapQuestions: z.array(GapQuestionSchema).max(MAX_GAP_QUESTIONS).default([]),
  source: z.enum(["discovery", "questionnaire"]),
});

/** I6: saving creates a new current version. */
export async function saveIcp(db: Db, userId: string, input: z.input<typeof SaveIcpSchema>) {
  const parsed = SaveIcpSchema.parse(input);
  const total = SECTION_KEYS.reduce((n, k) => n + parsed.sections[k].length, 0);
  if (total === 0) throw new Error("The ICP is empty");
  const draft = await getDraft(db, userId);
  const current = await db.query.icpVersions.findFirst({
    where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)),
  });
  const before = (draft ?? current)?.sections ?? null;
  const edited = countEditedLines(before, parsed.sections);

  const row = await db.transaction(async (tx) => {
    const last = await tx.query.icpVersions.findFirst({
      where: and(eq(icpVersions.userId, userId), ne(icpVersions.status, "draft")),
      orderBy: desc(icpVersions.version),
    });
    await tx.update(icpVersions).set({ isCurrent: false }).where(eq(icpVersions.userId, userId));
    await tx.delete(icpVersions).where(and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")));
    const [inserted] = await tx
      .insert(icpVersions)
      .values({
        userId,
        version: (last?.version ?? 0) + 1,
        status: "saved",
        source: parsed.source,
        sections: parsed.sections,
        gapQuestions: parsed.gapQuestions,
        isCurrent: true,
      })
      .returning();
    return inserted!;
  });
  await track(db, userId, "icp_saved", { version: row.version, editedLines: edited, source: parsed.source });
  return row;
}

/** Every line has evidence or the Guess label (I4). Used by tests and the editor. */
export function everyLineHasEvidence(s: IcpSections) {
  return SECTION_KEYS.every((k) =>
    s[k].every((l) => ["client", "answer", "guess"].includes(l.evidence.type) && (l.evidence.type !== "client" || !!l.evidence.ref)),
  );
}

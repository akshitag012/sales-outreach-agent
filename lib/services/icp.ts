import { and, asc, desc, eq, ne } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { clients, icpVersions, users } from "@/db/schema";
import { runStep } from "@/lib/llm";
import { track } from "@/lib/analytics";
import { domainOf } from "@/lib/domains";
import { SECTION_KEYS, lineKeys } from "@/lib/icp-diff";
import {
  GapQuestionSchema,
  ICP_SECTION_LABELS,
  IcpSectionsSchema,
  type GapQuestion,
  type IcpLine,
  type IcpSample,
  type IcpSections,
} from "@/lib/types";
import { icpDraftPrompt } from "@/prompts/icp-draft";
import { icpRevisePrompt, type IcpReviseVars } from "@/prompts/icp-revise";
import { icpSamplesPrompt } from "@/prompts/icp-samples";

/** I5: below this many clients the app shows the questionnaire instead of drafting. */
export const MIN_CLIENTS_FOR_DRAFT = 5;
export const MAX_GAP_QUESTIONS = 5;

export { SECTION_KEYS, diffSections, lineKey } from "@/lib/icp-diff";

export function emptySections(): IcpSections {
  return { whoWeSellTo: [], moreLikeThis: [], whyNowSignals: [], whoToContact: [], exclusions: [], fitScoreRule: [] };
}

export function listClients(db: Db, userId: string) {
  return db.query.clients.findMany({ where: eq(clients.userId, userId), orderBy: asc(clients.company) });
}

/** I2: the user removes (or restores) a client before the ICP is drafted. */
export async function setClientKept(db: Db, userId: string, clientId: string, kept: boolean) {
  await db.update(clients).set({ kept, edited: true }).where(and(eq(clients.userId, userId), eq(clients.id, clientId)));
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
  /** Documents, notes and pages of the quick setup a line may cite. */
  sourceIds: Map<string, string> = new Map(),
): IcpSections {
  const fix = <T extends IcpLine>(line: T): T => {
    const e = line.evidence;
    if (e.type === "client" && (!e.ref || !clientIds.has(e.ref))) return { ...line, evidence: { type: "guess" } };
    if (e.type === "client") return { ...line, evidence: { ...e, label: clientIds.get(e.ref!) } };
    if (e.type === "answer" && e.ref && !answerIds.has(e.ref)) return { ...line, evidence: { type: "guess" } };
    if (e.type === "source") return e.ref && sourceIds.has(e.ref) ? { ...line, evidence: { ...e, label: sourceIds.get(e.ref) } } : { ...line, evidence: { type: "guess" } };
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
  // Examples are companies the app suggested, or the user would like as clients.
  const kept = (await listClients(db, userId)).filter((c) => c.kept && c.relation !== "example");
  if (kept.length < MIN_CLIENTS_FOR_DRAFT) {
    throw new Error(`At least ${MIN_CLIENTS_FOR_DRAFT} clients are needed to draft an ICP`);
  }
  const answered = answers.filter((a) => a.answer?.trim());
  const { data } = await runStep(db, {
    userId,
    prompt: icpDraftPrompt,
    vars: {
      userDomain: domainOf(user.email),
      focus: user.discoveryFocus,
      clients: kept.map((c) => ({ id: c.id, company: c.company, domain: c.domain, relation: c.relation, evidenceType: c.evidenceType, note: c.evidenceNote })),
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
  source: z.enum(["discovery", "questionnaire", "setup"]),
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
    s[k].every((l) => ["client", "answer", "source", "guess"].includes(l.evidence.type) && (l.evidence.type !== "client" || !!l.evidence.ref)),
  );
}

/* ---------- Checking the ICP with sample companies, and redrafting it from feedback ---------- */

export const SAMPLE_COUNT = 5;

/** The version the ICP page is showing: the unsaved draft if there is one, otherwise the current version. */
export async function workingIcp(db: Db, userId: string) {
  return (
    (await getDraft(db, userId)) ??
    (await db.query.icpVersions.findFirst({ where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)) }))
  );
}

function plainIcp(s: IcpSections) {
  const out = {} as Record<keyof IcpSections, string[]>;
  for (const k of SECTION_KEYS) {
    out[k] = s[k].map((l) => ("title" in l && l.title ? `${l.title} (${l.subPersona}): cares about ${l.caresAbout}` : l.text));
  }
  return out;
}

const SamplesSchema = z.object({
  samples: z.array(z.object({ company: z.string().min(1), domain: z.string().optional(), reason: z.string().min(1) })).min(1),
});

/** Names 5 companies the working ICP would pick, each with a one line reason, and stores them on that version. */
export async function sampleCompanies(db: Db, userId: string): Promise<IcpSample[]> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  const icp = await workingIcp(db, userId);
  if (!user || !icp) throw new Error("Draft or save an ICP first");
  const exclude = [
    ...icp.sections.moreLikeThis.map((l) => l.text),
    ...(await listClients(db, userId)).map((c) => c.company),
    ...(icp.samples ?? []).map((x) => x.company),
  ];
  const { data } = await runStep(db, {
    userId,
    prompt: icpSamplesPrompt,
    vars: { userDomain: domainOf(user.email), icp: plainIcp(icp.sections), exclude: [...new Set(exclude)] },
    schema: SamplesSchema,
    tier: "sonnet",
  });
  const lower = new Set(exclude.map((x) => x.toLowerCase()));
  const samples: IcpSample[] = data.samples
    .filter((x) => !lower.has(x.company.toLowerCase()))
    .slice(0, SAMPLE_COUNT)
    .map((x, i) => ({ id: `s${Date.now().toString(36)}${i}`, company: x.company, domain: x.domain, reason: x.reason }));
  await db.update(icpVersions).set({ samples }).where(and(eq(icpVersions.userId, userId), eq(icpVersions.id, icp.id)));
  await track(db, userId, "icp_samples_shown", { count: samples.length });
  return samples;
}

export const ReviseIcpSchema = z.object({
  request: z.string().max(4000).default(""),
  votes: z
    .array(z.object({ id: z.string(), vote: z.enum(["up", "down"]).optional(), note: z.string().max(1000).optional() }))
    .max(20)
    .default([]),
});

/**
 * Redrafts the working ICP from thumbs up or down on sample companies and a free text "what should change".
 * The result is a draft (I6: nothing is versioned until the user saves) that remembers what it started from,
 * so the page can highlight the changes.
 */
export async function reviseIcp(db: Db, userId: string, input: z.input<typeof ReviseIcpSchema>) {
  const { request, votes } = ReviseIcpSchema.parse(input);
  const icp = await workingIcp(db, userId);
  if (!icp) throw new Error("Draft or save an ICP first");

  // Only votes on this version's own samples count.
  const byId = new Map(votes.map((v) => [v.id, v]));
  const samples = (icp.samples ?? []).map((x) => {
    const v = byId.get(x.id);
    return v ? { ...x, vote: v.vote, note: v.note?.trim() || undefined } : x;
  });
  const feedback: IcpReviseVars["feedback"] = samples
    .filter((x) => x.vote)
    .map((x) => ({
      id: `f-${x.id}`,
      kind: x.vote === "up" ? ("good_fit" as const) : ("not_a_fit" as const),
      company: x.company,
      companyReason: x.reason,
      text: x.note ?? "",
    }));
  if (request.trim()) feedback.push({ id: "f-request", kind: "change_request", text: request.trim() });
  if (feedback.length === 0) throw new Error("Rate a sample company or say what should change");

  const { data } = await runStep(db, {
    userId,
    prompt: icpRevisePrompt,
    vars: { sections: icp.sections, feedback },
    schema: z.object({ sections: IcpSectionsSchema, summary: z.string().min(1) }),
    tier: "sonnet",
  });

  // I4: evidence may cite a kept client, an earlier answer or this feedback; anything else becomes a guess.
  const kept = (await listClients(db, userId)).filter((c) => c.kept);
  const answerIds = new Set<string>([
    ...icp.gapQuestions.filter((q) => q.answer?.trim()).map((q) => q.id),
    ...feedback.map((f) => f.id),
    ...(icp.source === "questionnaire" ? SECTION_KEYS : []),
  ]);
  // A line that came from a document of the quick setup keeps saying so.
  const sources = new Map(
    SECTION_KEYS.flatMap((k) => icp.sections[k].map((l) => l.evidence)).flatMap((e) => (e.type === "source" && e.ref ? [[e.ref, e.label ?? "Your documents"] as const] : [])),
  );
  const sections = sanitizeEvidence(data.sections, new Map(kept.map((c) => [c.id, c.company])), answerIds, sources);
  for (const k of SECTION_KEYS) {
    for (const l of sections[k]) if (l.evidence.type === "answer" && l.evidence.ref?.startsWith("f-")) l.evidence.label = "Your feedback";
  }

  const base = icp.revision && icp.status === "draft" ? icp.revision : null;
  const current = await db.query.icpVersions.findFirst({ where: and(eq(icpVersions.userId, userId), eq(icpVersions.isCurrent, true)) });
  await db.delete(icpVersions).where(and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")));
  const [row] = await db
    .insert(icpVersions)
    .values({
      userId,
      version: 0,
      status: "draft",
      source: icp.source,
      sections,
      gapQuestions: icp.gapQuestions,
      isCurrent: false,
      samples: null,
      revision: {
        // Highlights compare against what the user last saw saved, across several rounds of feedback.
        baseSections: base?.baseSections ?? icp.sections,
        basedOnVersion: base?.basedOnVersion ?? (icp.status === "saved" ? icp.version : (current?.version ?? 0)),
        summary: data.summary,
        request: request.trim() || null,
      },
    })
    .returning();
  await track(db, userId, "icp_revised", {
    votesUp: feedback.filter((f) => f.kind === "good_fit").length,
    votesDown: feedback.filter((f) => f.kind === "not_a_fit").length,
    request: !!request.trim(),
    changedLines: countEditedLines(icp.sections, sections),
  });
  return row!;
}

/** Drops the unsaved draft, going back to the current version. */
export async function discardDraft(db: Db, userId: string) {
  await db.delete(icpVersions).where(and(eq(icpVersions.userId, userId), eq(icpVersions.status, "draft")));
}

/** Section labels in display order. */
export const SECTION_ORDER = SECTION_KEYS.map((k) => ({ key: k, label: ICP_SECTION_LABELS[k] }));

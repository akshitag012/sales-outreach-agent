/**
 * M5 drafting and approval (D1 to D7).
 * The draft writer (Sonnet) writes, the quality check (Haiku) reviews, a failing draft is
 * rewritten once and then flagged. Approving an email creates a Gmail draft. Nothing here
 * sends mail: the GoogleApi interface has no send method.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Db } from "@/db";
import { getCurrentIcp } from "@/db/queries/scoped";
import { clients, evidence, feedbackNotes, leads, messages, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import { runStep } from "@/lib/llm";
import { domainOf } from "@/lib/domains";
import { hasNoSignIn } from "@/lib/services/workspaces";
import { getAccessToken, GoogleNotConnectedError, withAccessToken } from "@/lib/google/tokens";
import type { GoogleApi } from "@/lib/google/types";
import { gate, type Gate } from "@/lib/gate";
import { givesAway, hintsAt, namesCompany, withoutName } from "@/lib/client-names";
import type { Client } from "@/lib/services/clients";
import { companyKey } from "@/lib/services/connections";
import { confirmedNotes, EDIT_TO_LEARN, getVoiceProfile, learnFromEdit } from "@/lib/services/voice";
import { getStrategyOrDefault } from "@/lib/services/strategy";
import { editDistance, wordCount } from "@/lib/text";
import { NOT_KNOWN, type ClientMatch, type ContactLine, type QualityResult } from "@/lib/types";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS, draftWriterPrompt, type DraftWriterVars } from "@/prompts/draft-writer";
import { followUpWriterPrompt } from "@/prompts/follow-up-writer";
import { qualityCheckPrompt, type QualityCheckVars } from "@/prompts/quality-check";
import { BASELINE_VOICE, DISCOVERY_ASK, DISCOVERY_ASK_SHORT } from "@/prompts/baseline-voice";
import { voiceProblems } from "@/lib/voice-lint";
import { reasonOf } from "@/lib/claims";
import { isAway } from "@/lib/ooo";
import { todayFor } from "@/lib/today";
import { correctReason, timingProblems } from "@/lib/timing";
import { rejectLead } from "./research";
import { stripSignOff, withSignOff, type Sender } from "@/lib/signature";

const senderOf = (u: { name: string | null; signature: string | null } | undefined): Sender => ({
  name: u?.name ?? null,
  signature: u?.signature ?? null,
});

export type DraftDeps = { google: GoogleApi; now?: () => Date };

type Lead = typeof leads.$inferSelect;
type Message = typeof messages.$inferSelect;
export type Channel = "email" | "linkedin";
export type Written = { subject: string | null; body: string };
export type PriorContact = DraftWriterVars["priorContact"];

const WrittenSchema = z.object({
  subject: z.string().nullable().optional(),
  body: z.string().min(1),
});
const QualitySchema = z.object({ pass: z.boolean(), reasons: z.array(z.string()).default([]) });

export const FEEDBACK_NOTES_IN_PROMPT = 20;
const ACTIVE: Message["status"][] = ["drafted", "flagged"];

export class DraftError extends Error {}

/**
 * D1: every channel we can reach the lead on. A lead with an email and a LinkedIn URL gets both
 * drafts, and the user approves either or both; with only one, just that one.
 */
export function channelsFor(lead: Pick<Lead, "email" | "linkedinUrl">): Channel[] {
  const out: Channel[] = [];
  if (lead.email) out.push("email");
  if (lead.linkedinUrl) out.push("linkedin");
  return out;
}

/** Message statuses that settle a channel for a step: nothing more to draft there. */
const SETTLED: Message["status"][] = ["drafted", "flagged", "approved", "sent", "rejected"];

/** D1 limits checked in code, before the model's quality check. */
export function limitProblems(channel: Channel, w: Written): string[] {
  const out: string[] = [];
  if (channel === "email") {
    if (!w.subject?.trim()) out.push("The email needs a subject.");
    const n = wordCount(w.body);
    if (n >= EMAIL_MAX_WORDS) out.push(`The email body is ${n} words; it must be under ${EMAIL_MAX_WORDS}.`);
  } else {
    const n = w.body.length;
    if (n >= LINKEDIN_MAX_CHARS) out.push(`The LinkedIn message is ${n} characters; it must be under ${LINKEDIN_MAX_CHARS}.`);
  }
  return out;
}

export async function recentFeedback(db: Db, userId: string, limit = FEEDBACK_NOTES_IN_PROMPT) {
  const rows = await db
    .select({ text: feedbackNotes.text })
    .from(feedbackNotes)
    .where(eq(feedbackNotes.userId, userId))
    .orderBy(desc(feedbackNotes.createdAt))
    .limit(limit);
  return rows.map((r) => r.text);
}

/** D2: earlier emails and meetings with the lead's company, from Gmail and Calendar. Headers only. None without a Google connection. */
export async function priorContact(db: Db, userId: string, lead: Lead, deps: DraftDeps): Promise<PriorContact> {
  const domain = lead.domain ?? (lead.website ? domainOf(lead.website) : null);
  if (!domain) return [];
  let token: string;
  try {
    token = await getAccessToken(db, userId, deps.google);
  } catch (e) {
    if (e instanceof GoogleNotConnectedError) return [];
    throw e;
  }
  const [from, to] = await Promise.all([
    deps.google.searchMessages(token, `from:@${domain} newer_than:2y`, 5),
    deps.google.searchMessages(token, `to:@${domain} newer_than:2y`, 5),
  ]);
  const now = deps.now?.() ?? new Date();
  const events = await deps.google.listEvents(token, { timeMin: new Date(now.getTime() - 365 * 86_400_000), timeMax: now });
  const seen = new Set<string>();
  const out: PriorContact = [];
  for (const m of [...from, ...to]) {
    if (seen.has(m.id)) continue;
    seen.add(m.id);
    out.push({ kind: "email", date: m.date.slice(0, 10), subject: m.subject });
  }
  for (const e of events) {
    if (e.attendees.some((a) => a.toLowerCase().endsWith(`@${domain}`))) {
      out.push({ kind: "meeting", date: e.start.slice(0, 10), subject: e.summary });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date)).slice(0, 5);
}

/**
 * The user's own work for the client this lead is like, for the message. Only for a client they work with or worked with,
 * and without its name unless the user allowed that. Null when what is known would give the client away.
 */
export function similarWorkFor(match: ClientMatch | null, list: Client[]): DraftWriterVars["similarWork"] {
  if (!match?.client || match.strength === "none") return null;
  // The list may have changed since the lead was compared, so it decides, not the stored match.
  const key = companyKey(match.client);
  const c = list.find((x) => companyKey(x.company) === key);
  if (!c?.about || (c.relation !== "current" && c.relation !== "past") || givesAway(c.about, c.company, c.domain)) return null;
  const work = c.work && (c.nameable ? c.work : withoutName(c.work, c.company, c.domain));
  return { what: c.about, relation: c.relation, work: work || null, name: c.nameable ? c.company : null };
}

/** Client names to keep out of a message, and the words that may stand in it all the same. */
export type Unnamed = { clients: { company: string; example: boolean }[]; known: string };

/**
 * Clients the user has not allowed in messages, except where their own words for messages, or the lead's news, name
 * them. A client taken off the list counts too: the profile may still mention it.
 */
function unnamed(all: Client[], allowed: (string | null | undefined)[]): Unnamed {
  const known = allowed.filter(Boolean).join("\n");
  return { clients: all.filter((c) => !c.nameable && !namesCompany(known, c.company)).map((c) => ({ company: c.company, example: c.relation === "example" })), known };
}

/** The clients a text names, or gives away with a part of their name. Of an example only the whole name counts. */
const namedIn = (text: string, o: Unnamed) => o.clients.filter((c) => (c.example ? namesCompany(text, c.company) : hintsAt(text, c.company, o.known))).map((c) => c.company);

/**
 * D3: writes, checks, and rewrites once with the problems found. Returns the last attempt and
 * its quality result; a draft that fails twice comes back with pass false and is flagged.
 */
/** LinkedIn notes end with the short form of the ask, so they fit. Where the whole sentence fits too, it is used. */
export function wholeAsk(body: string): string {
  const whole = body.replace(DISCOVERY_ASK_SHORT, DISCOVERY_ASK);
  return whole.length < LINKEDIN_MAX_CHARS ? whole : body;
}

export async function writeChecked(
  db: Db,
  userId: string,
  o: {
    channel: Channel;
    write: (fix: string[]) => Promise<Written>;
    /** The app adds the sign off; limits and the quality check see the final text. */
    sender?: Sender;
    company?: string | null;
    /** The voice notes' "avoid" list, checked in code with the baseline's banned words. */
    avoid?: string[];
    /** The user's hook. It wins over the baseline, so a quiz may ask several questions. */
    hook?: boolean;
    /** Clients the message must not name. */
    unnamed?: Unnamed;
    checkVars: Omit<QualityCheckVars, "channel" | "subject" | "body">;
  },
): Promise<{ written: Written; quality: QualityResult }> {
  let fix: string[] = [];
  let written: Written = { subject: null, body: "" };
  let reasons: string[] = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    written = await o.write(fix);
    // Baseline voice checks run on the model's own text, before the app adds the sign off.
    const voice = voiceProblems(written.subject, written.body, o.avoid, { hook: o.hook, company: o.checkVars.lead.company });
    if (o.sender) written = { ...written, body: withSignOff(o.channel, written.body, o.sender, o.company) };
    if (o.channel === "linkedin") written = { ...written, body: wholeAsk(written.body) };
    const { today, lead, evidence } = o.checkVars;
    reasons = [
      ...voice,
      ...limitProblems(o.channel, written),
      ...(o.unnamed ? namedIn(`${written.subject ?? ""}\n${written.body}`, o.unnamed) : []).map((c) => `It names ${c}, a client you have not allowed in messages. Describe them without the name.`),
      ...timingProblems(`${written.subject ?? ""}\n${written.body}`, today, [lead.reason ?? "", ...evidence.map((e) => e.quote ?? "")]),
    ];
    if (reasons.length === 0) {
      const { data } = await runStep(db, {
        userId,
        prompt: qualityCheckPrompt,
        vars: { channel: o.channel, subject: written.subject, body: written.body, ...o.checkVars },
        schema: QualitySchema,
        tier: "haiku",
        maxTokens: 2000,
      });
      reasons = data.pass ? [] : data.reasons.length ? data.reasons : ["The quality check failed without a reason."];
    }
    if (reasons.length === 0) return { written, quality: { pass: true, reasons: [], attempts: attempt } };
    fix = reasons;
  }
  return { written, quality: { pass: false, reasons, attempts: 2 } };
}

async function leadEvidence(db: Db, userId: string, leadId: string) {
  const rows = await db
    .select()
    .from(evidence)
    .where(and(eq(evidence.userId, userId), eq(evidence.leadId, leadId)));
  return rows.map((e) => ({ url: e.url, publishedOn: e.publishedOn, quote: e.quote }));
}

async function writerContext(db: Db, userId: string, lead: Lead, deps: DraftDeps, withPrior: boolean) {
  const [user, icp, voice, notes, ev, prior, all] = await Promise.all([
    db.query.users.findFirst({ where: eq(users.id, userId) }),
    getCurrentIcp(db, userId),
    getVoiceProfile(db, userId),
    recentFeedback(db, userId),
    leadEvidence(db, userId, lead.id),
    withPrior ? priorContact(db, userId, lead, deps) : Promise.resolve([] as PriorContact),
    db.query.clients.findMany({ where: eq(clients.userId, userId) }),
  ]);
  const persona = icp?.sections.whoToContact.find(
    (c: ContactLine) => c.subPersona.toLowerCase() === (lead.subPersona ?? "").toLowerCase(),
  );
  // V5: with nothing saved, or only a hook, the baseline voice supplies the style.
  const voiceVars: DraftWriterVars["voice"] = {
    notes: confirmedNotes(voice?.notes ?? BASELINE_VOICE),
    // Learned examples, and drafts the user rewrote before approving (newest first), whatever the mode.
    examples: (voice?.examples ?? []).slice(0, 3).map((e) => ({ subject: e.subject, body: e.body })),
    hookText: voice?.mode === "hook" ? voice.hookText : null,
  };
  const today = (deps.now?.() ?? new Date()).toISOString().slice(0, 10);
  const { fact, guess } = reasonOf(lead);
  const { offer, proof } = voiceVars.notes;
  // What the user wrote for messages, and the news with a source, may name a client. Feedback ("never mention Acme"),
  // example emails and the app's guesses are no permission.
  const quiet = unnamed(all, [offer, proof, voiceVars.hookText, lead.warmIntro, lead.company, lead.stakeholderName, fact, ...ev.map((e) => e.quote)]);
  const clean = (text: string | null) => !text || namedIn(text, quiet).length === 0;
  const vars = {
    today,
    sender: { name: user?.name ?? null, email: user && !hasNoSignIn(user.email) ? user.email : "" },
    lead: {
      company: lead.company,
      website: lead.website,
      stakeholderName: lead.stakeholderName,
      title: lead.title,
      subPersona: lead.subPersona,
      // The date may have passed since the lead was researched.
      reason: fact && correctReason(fact, today, ev.map((e) => e.quote ?? "")),
      reasonGuess: clean(guess) ? guess : null,
      reasonUrl: lead.reasonUrl,
      reasonDate: lead.reasonDate,
      about: (lead.about ?? []).filter((a) => !a.guess || clean(a.text)),
    },
    personaCaresAbout: persona && persona.caresAbout !== NOT_KNOWN ? persona.caresAbout : null,
    whatWeSell: icp?.sections.whoWeSellTo.map((l) => l.text) ?? [],
    evidence: ev,
    voice: voiceVars,
    priorContact: prior,
    feedbackNotes: notes,
    warmIntro: lead.warmIntro ?? null,
    similarWork: similarWorkFor(lead.clientMatch, all.filter((c) => c.kept)),
  };
  return { vars, unnamed: quiet };
}

const MAX_STEP = 3;

/** Messages already sent to a lead, oldest first. */
export function sentMessages(db: Db, userId: string, leadId: string) {
  return db
    .select()
    .from(messages)
    .where(and(eq(messages.userId, userId), eq(messages.leadId, leadId), eq(messages.status, "sent")))
    .orderBy(asc(messages.stepNumber));
}

/** The step a lead is on: the next follow up when one is due, otherwise the latest step with messages. */
function currentStepFor(lead: Lead, msgs: Message[]) {
  if (lead.outreachStatus === "follow_up_needed") return lead.currentStep + 1;
  const live = msgs.filter((m) => SETTLED.includes(m.status));
  return live.length ? Math.max(...live.map((m) => m.stepNumber)) : 0;
}

/** Whether the lead is still at its first message, when a channel it did not have before can be added. */
export const atFirstMessage = (lead: Lead, msgs: Message[]) => currentStepFor(lead, msgs) === 0;

const DRAFTABLE: Lead["outreachStatus"][] = ["not_contacted", "drafted", "approved", "sent", "follow_up_needed"];

/**
 * D1 to D3 and T2: drafts every message the lead still needs at its current step and puts them
 * in the approval queue. Step 0 is the first outreach (draft writer) on each channel we have;
 * steps 1 to 3 are follow ups (follow up writer) on each channel the first outreach went out on,
 * in the same Gmail thread for email. A channel that already has a draft, an approved or sent
 * message, or that the user skipped, is left alone.
 */
export async function draftLeadMessages(db: Db, userId: string, leadId: string, deps: DraftDeps): Promise<Message[]> {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new DraftError("Lead not found");
  const all = await db.select().from(messages).where(and(eq(messages.userId, userId), eq(messages.leadId, leadId)));
  const step = currentStepFor(lead, all);
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  // A redraft asked for while this one was being written keeps its own request mark.
  const requestDone = lead.draftRequestedAt
    ? sql`case when ${leads.draftRequestedAt} = ${lead.draftRequestedAt.toISOString()}::timestamptz then null else ${leads.draftRequestedAt} end`
    : sql`${leads.draftRequestedAt}`;
  const clear = (draftError: string | null = null) =>
    db.update(leads).set({ draftRequestedAt: requestDone, draftError }).where(and(eq(leads.userId, userId), eq(leads.id, leadId)));
  if (!DRAFTABLE.includes(lead.outreachStatus) || step > MAX_STEP) {
    await clear();
    return [];
  }
  const sent = all.filter((m) => m.status === "sent").sort((a, b) => a.stepNumber - b.stepNumber);
  const wanted: Channel[] = step === 0 ? channelsFor(lead) : [...new Set(sent.filter((m) => m.stepNumber === 0).map((m) => m.channel))];
  if (wanted.length === 0) {
    await clear(step === 0 ? "No email or LinkedIn URL was found for this lead, so there is nothing to draft." : null);
    return [];
  }
  const missing = wanted.filter((c) => !all.some((m) => m.stepNumber === step && m.channel === c && SETTLED.includes(m.status)));
  if (missing.length === 0) {
    await clear();
    return [];
  }
  try {
    const { vars: ctx, unnamed } = await writerContext(db, userId, lead, deps, step === 0);
    const strategy = step > 0 ? await getStrategyOrDefault(db, userId) : null;
    const out: Message[] = [];
    for (const channel of missing) {
      const first = sent.find((m) => m.stepNumber === 0 && m.channel === channel);
      let write: (fix: string[]) => Promise<Written>;
      let checkPrior: PriorContact = ctx.priorContact;
      if (step === 0) {
        write = async (fix) => {
          const { data } = await runStep(db, {
            userId,
            prompt: draftWriterPrompt,
            vars: { channel, stepNumber: 0, ...ctx, fixFromLastAttempt: fix },
            schema: WrittenSchema,
            tier: "sonnet",
            maxTokens: 4000,
          });
          return { subject: channel === "email" ? (data.subject ?? null) : null, body: data.body.trim() };
        };
      } else {
        const purpose = strategy!.find((x) => x.stepNumber === step)!.purpose;
        const mine = sent.filter((m) => m.channel === channel);
        const thread = mine.map((m) => ({
          stepNumber: m.stepNumber,
          sentAt: m.sentAt?.toISOString().slice(0, 10) ?? null,
          subject: m.subject,
          body: m.approvedText ?? m.generatedText,
        }));
        checkPrior = mine.map((m) => ({ kind: "email" as const, date: m.sentAt?.toISOString().slice(0, 10) ?? "", subject: m.subject ?? m.generatedText.slice(0, 80) }));
        const subject = channel === "email" ? `Re: ${(first?.subject ?? "").replace(/^re:\s*/i, "")}` : null;
        const { priorContact: _omit, ...rest } = ctx;
        void _omit;
        write = async (fix) => {
          const { data } = await runStep(db, {
            userId,
            prompt: followUpWriterPrompt,
            vars: { ...rest, channel, stepNumber: step as 1 | 2 | 3, stepPurpose: purpose, thread, fixFromLastAttempt: fix },
            schema: WrittenSchema,
            tier: "sonnet",
            maxTokens: 4000,
          });
          return { subject, body: data.body.trim() };
        };
      }
      const { written, quality } = await writeChecked(db, userId, {
        channel,
        write,
        sender: senderOf(user),
        company: lead.company,
        avoid: ctx.voice.notes.avoid,
        hook: !!ctx.voice.hookText,
        unnamed,
        checkVars: {
          today: ctx.today,
          lead: { company: lead.company, stakeholderName: lead.stakeholderName, reason: ctx.lead.reason },
          guesses: [ctx.lead.reasonGuess, ...ctx.lead.about.filter((a) => a.guess).map((a) => a.text)].filter((g): g is string => !!g),
          evidence: ctx.evidence.map((e) => ({ url: e.url, quote: e.quote })),
          priorContact: checkPrior,
          similarWork: ctx.similarWork ?? null,
          senderProof: ctx.voice.notes.proof ?? null,
        },
      });
      const msg = await db.transaction(async (tx) => {
        // The lead may have been rejected, or have replied, while the draft was being written.
        const [current] = await tx
          .select({ status: leads.outreachStatus, email: leads.email })
          .from(leads)
          .where(and(eq(leads.userId, userId), eq(leads.id, leadId)))
          .for("update");
        if (!current || !DRAFTABLE.includes(current.status)) return null;
        await tx
          .update(messages)
          .set({ status: "superseded" })
          .where(
            and(
              eq(messages.userId, userId),
              eq(messages.leadId, leadId),
              eq(messages.stepNumber, step),
              eq(messages.channel, channel),
              inArray(messages.status, ACTIVE),
            ),
          );
        const [row] = await tx
          .insert(messages)
          .values({
            userId,
            leadId,
            channel,
            stepNumber: step,
            // The address may have been changed while this was being written.
            toEmail: channel === "email" ? (first?.toEmail ?? current.email ?? lead.email) : null,
            subject: written.subject,
            generatedText: written.body,
            quality,
            status: quality.pass ? "drafted" : "flagged",
            gmailThreadId: first?.gmailThreadId ?? null,
          })
          .returning();
        return row!;
      });
      if (!msg) {
        await clear();
        return out;
      }
      out.push(msg);
    }
    // A lead already approved or sent on one channel keeps that status while the other waits.
    await db
      .update(leads)
      .set({ outreachStatus: "drafted" })
      .where(and(eq(leads.userId, userId), eq(leads.id, leadId), inArray(leads.outreachStatus, ["not_contacted", "follow_up_needed"])));
    await clear();
    return out;
  } catch (e) {
    await clear(`Drafting failed: ${(e as Error).message}`.slice(0, 500));
    throw e;
  }
}

/** Drafts what the lead needs and returns the first new message (the email when there is one). */
export async function draftLead(db: Db, userId: string, leadId: string, deps: DraftDeps): Promise<Message | null> {
  const out = await draftLeadMessages(db, userId, leadId, deps);
  return out.find((m) => m.channel === "email") ?? out[0] ?? null;
}

/**
 * Marks leads as waiting for a draft and returns their IDs. With no IDs given, picks every lead
 * that is not contacted and has no active draft.
 */
export async function requestDrafts(db: Db, userId: string, leadIds?: string[], now = new Date()): Promise<string[]> {
  const where = [eq(leads.userId, userId), inArray(leads.outreachStatus, DRAFTABLE)];
  if (leadIds) {
    if (leadIds.length === 0) return [];
    where.push(inArray(leads.id, leadIds));
  } else {
    where.push(eq(leads.outreachStatus, "not_contacted"), isNull(leads.draftError));
  }
  const rows = await db
    .update(leads)
    .set({ draftRequestedAt: now, draftError: null })
    .where(and(...where))
    .returning({ id: leads.id });
  return rows.map((r) => r.id);
}

/** Leads whose drafts are written side by side. */
export const DRAFTS_AT_ONCE = 3;

/**
 * Runs queued drafts, a few leads at once; one lead's failure does not stop the others. Callers that hand over leads as
 * they come in share one gate. `before` runs ahead of each lead's own draft.
 */
export async function draftLeads(
  db: Db,
  userId: string,
  leadIds: string[],
  deps: DraftDeps,
  o: { gate?: Gate; before?: (leadId: string) => Promise<unknown> } = {},
) {
  const through = o.gate ?? gate(DRAFTS_AT_ONCE);
  let ok = 0;
  await Promise.all(
    leadIds.map(async (id) => {
      try {
        const written = await through(async () => {
          await o.before?.(id);
          return draftLeadMessages(db, userId, id, deps);
        });
        ok += written.length;
      } catch (e) {
        console.error(`Draft for lead ${id} failed`, (e as Error).message);
      }
    }),
  );
  return { drafted: ok };
}

/**
 * Channels whose old draft was replaced on request and whose new one is not stored yet, or failed.
 * The Drafts page keeps showing them, so the channel does not vanish while its draft is written.
 */
async function listRedrafting(db: Db, userId: string) {
  const rows = await db
    .select({ message: messages, lead: leads })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, userId)))
    .where(
      and(
        eq(messages.userId, userId),
        inArray(leads.outreachStatus, DRAFTABLE),
        sql`(${leads.draftRequestedAt} is not null or ${leads.draftError} is not null)`,
      ),
    )
    .orderBy(desc(messages.createdAt));
  const taken = new Set<string>();
  return rows.filter(({ message: m }) => {
    if (m.status !== "superseded") return false;
    const key = `${m.leadId}:${m.channel}`;
    const settled = rows.some(
      ({ message: x }) => x.leadId === m.leadId && x.channel === m.channel && x.stepNumber >= m.stepNumber && SETTLED.includes(x.status),
    );
    const laterStep = rows.some(({ message: x }) => x.leadId === m.leadId && x.stepNumber > m.stepNumber);
    if (settled || laterStep || taken.has(key)) return false;
    taken.add(key);
    return true;
  });
}

/** D4: the approval queue. */
export async function listQueue(db: Db, userId: string, now = new Date()) {
  const today = await todayFor(db, userId, now);
  const rows = await db
    .select({ message: messages, lead: leads })
    .from(messages)
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, userId)))
    .where(and(eq(messages.userId, userId), inArray(messages.status, ["drafted", "flagged", "approved"])))
    .orderBy(desc(messages.createdAt));
  const pending = await db.query.leads.findMany({
    where: and(eq(leads.userId, userId), sql`${leads.draftRequestedAt} is not null`),
  });
  const failed = await db.query.leads.findMany({
    where: and(eq(leads.userId, userId), sql`${leads.draftError} is not null`, inArray(leads.outreachStatus, ["not_contacted", "drafted"])),
  });
  const undrafted = await db.query.leads.findMany({
    where: and(eq(leads.userId, userId), eq(leads.outreachStatus, "not_contacted"), isNull(leads.draftRequestedAt), isNull(leads.draftError)),
  });
  return {
    // A lead turned down in Outreach AI keeps its drafts, in case the verdict changes. They are not up for review.
    toReview: rows.filter((r) => r.message.status !== "approved" && r.lead.outreachStatus !== "rejected" && !isAway(r.lead.oooUntil, today)),
    /** T6b: drafts held back while the lead is out of office. They return to the queue when the lead does. */
    paused: rows.filter((r) => r.message.status !== "approved" && r.lead.outreachStatus !== "rejected" && isAway(r.lead.oooUntil, today)),
    today,
    redrafting: await listRedrafting(db, userId),
    approved: rows.filter((r) => r.message.status === "approved"),
    drafting: pending,
    failed,
    undrafted,
  };
}

async function activeMessage(db: Db, userId: string, messageId: string) {
  const msg = await db.query.messages.findFirst({ where: and(eq(messages.userId, userId), eq(messages.id, messageId)) });
  if (!msg) throw new DraftError("Draft not found");
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, msg.leadId)) });
  if (!lead) throw new DraftError("Lead not found");
  return { msg, lead };
}

/**
 * D4, D5, D7: approves a draft, optionally edited. An email becomes a Gmail draft addressed to
 * the lead (drafts.create); nothing is sent. A LinkedIn message is stored for Copy and open.
 * With saveToGmail false an email is stored the same way, for a user who copies it and sends it themselves.
 */
export async function approveMessage(
  db: Db,
  userId: string,
  messageId: string,
  edits: { subject?: string | null; body?: string },
  deps: DraftDeps,
  /** Without Gmail the user copies an approved email and sends it from their own email app. */
  opts: { saveToGmail?: boolean } = {},
) {
  const { msg, lead } = await activeMessage(db, userId, messageId);
  if (!ACTIVE.includes(msg.status)) throw new DraftError("This draft is no longer waiting for approval");
  const now = deps.now?.() ?? new Date();
  if (isAway(lead.oooUntil, await todayFor(db, userId, now))) {
    throw new DraftError(`${lead.stakeholderName ?? lead.company} is out of office. This draft can be approved from ${lead.oooUntil}.`);
  }
  const body = (edits.body ?? msg.generatedText).trim();
  const subject = msg.channel === "email" ? (edits.subject ?? msg.subject ?? "").trim() : null;
  if (!body) throw new DraftError("The message is empty");
  if (msg.channel === "email" && !subject) throw new DraftError("The email needs a subject");
  const distance = editDistance(msg.generatedText, body) + (subject !== null ? editDistance(msg.subject ?? "", subject) : 0);

  let gmail: { draftId: string; messageId: string; threadId: string } | null = null;
  const to = msg.channel === "email" ? (msg.toEmail ?? lead.email) : null;
  if (msg.channel === "email" && !to) throw new DraftError("This lead has no email address");
  if (to && opts.saveToGmail !== false) {
    const first =
      msg.stepNumber > 0
        ? await db.query.messages.findFirst({
            where: and(eq(messages.userId, userId), eq(messages.leadId, lead.id), eq(messages.stepNumber, 0), eq(messages.channel, "email"), eq(messages.status, "sent")),
          })
        : null;
    gmail = await withAccessToken(db, userId, deps.google, async (token) => {
      // A follow up replies in the same Gmail thread, after the latest message in it.
      const threadId = first?.gmailThreadId;
      const replyTo = threadId ? { threadId, inReplyTo: (await deps.google.getThread(token, threadId)).at(-1)?.rfcMessageId } : {};
      return deps.google.createDraft(token, { to, subject: subject!, body, ...replyTo });
    }).catch((e) => {
      throw e instanceof GoogleNotConnectedError ? new DraftError("The app can no longer reach your Gmail, so the email was not saved there. Connect Gmail again, then approve it once more.") : e;
    });
  }

  const [updated] = await db
    .update(messages)
    .set({
      status: "approved",
      subject,
      approvedText: body,
      editDistance: distance,
      approvedAt: now,
      gmailDraftId: gmail?.draftId ?? null,
      gmailMessageId: gmail?.messageId ?? null,
      gmailThreadId: gmail?.threadId ?? msg.gmailThreadId,
    })
    .where(and(eq(messages.userId, userId), eq(messages.id, msg.id)))
    .returning();
  if (["not_contacted", "drafted", "follow_up_needed"].includes(lead.outreachStatus)) {
    await db.update(leads).set({ outreachStatus: "approved" }).where(and(eq(leads.userId, userId), eq(leads.id, lead.id)));
  }
  await track(db, userId, "draft_approved", { messageId: msg.id, channel: msg.channel, step: msg.stepNumber, edited: distance > 0, editDistance: distance });
  if (distance >= EDIT_TO_LEARN) {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    await learnFromEdit(db, userId, { subject, body: stripSignOff(body, senderOf(user), lead.company) });
  }
  if (gmail) await track(db, userId, "gmail_draft_created", { messageId: msg.id, gmailDraftId: gmail.draftId });
  return updated!;
}

/** D4, D6: stores a feedback note and queues a new draft for the lead that uses it. */
export async function addFeedback(db: Db, userId: string, messageId: string, text: string, now = new Date()) {
  const note = text.trim();
  if (!note) throw new DraftError("Write the feedback first");
  const { msg, lead } = await activeMessage(db, userId, messageId);
  await db.insert(feedbackNotes).values({ userId, messageId: msg.id, text: note.slice(0, 1000) });
  await track(db, userId, "feedback_added", { messageId: msg.id });
  if (!ACTIVE.includes(msg.status)) return [];
  await supersede(db, userId, msg, lead);
  return requestDrafts(db, userId, [lead.id], now);
}

/** Takes a draft out of the queue; the new one replaces it when the draft job finishes. */
async function supersede(db: Db, userId: string, msg: Message, lead: Lead) {
  await db.update(messages).set({ status: "superseded" }).where(and(eq(messages.userId, userId), eq(messages.id, msg.id)));
  if (msg.stepNumber > 0 && lead.outreachStatus === "drafted") {
    // With no other message left at this follow up step, the lead still needs it written.
    const others = await db
      .select({ id: messages.id })
      .from(messages)
      .where(
        and(
          eq(messages.userId, userId),
          eq(messages.leadId, lead.id),
          eq(messages.stepNumber, msg.stepNumber),
          inArray(messages.status, SETTLED),
        ),
      );
    if (others.length === 0) {
      await db.update(leads).set({ outreachStatus: "follow_up_needed" }).where(and(eq(leads.userId, userId), eq(leads.id, lead.id)));
    }
  }
}

/** Rewrites every draft still waiting for this lead, for example after the user adds a person they both know. */
export async function redraftLead(db: Db, userId: string, leadId: string, now = new Date()) {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new DraftError("Lead not found");
  const waiting = await db.query.messages.findMany({ where: and(eq(messages.userId, userId), eq(messages.leadId, leadId), inArray(messages.status, ACTIVE)) });
  if (!waiting.length) return [];
  for (const m of waiting) await supersede(db, userId, m, { ...lead, outreachStatus: (await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) }))!.outreachStatus });
  await track(db, userId, "lead_redrafted", { leadId, drafts: waiting.length });
  return requestDrafts(db, userId, [leadId], now);
}

/** Either or both: the user skips one channel's draft for this lead without rejecting the lead. */
export async function skipMessage(db: Db, userId: string, messageId: string, now = new Date()) {
  const { msg, lead } = await activeMessage(db, userId, messageId);
  if (!ACTIVE.includes(msg.status)) throw new DraftError("This draft is no longer waiting for approval");
  await db.update(messages).set({ status: "rejected" }).where(and(eq(messages.userId, userId), eq(messages.id, msg.id)));
  await track(db, userId, "draft_skipped", { messageId: msg.id, channel: msg.channel, step: msg.stepNumber });
  if (msg.stepNumber === 0 || lead.outreachStatus !== "drafted") return;
  // With this follow up skipped on every channel, the lead moves on: the next one, or the close, still comes.
  const live = await db.query.messages.findFirst({
    where: and(
      eq(messages.userId, userId),
      eq(messages.leadId, lead.id),
      eq(messages.stepNumber, msg.stepNumber),
      inArray(messages.status, [...ACTIVE, "approved", "sent"]),
    ),
  });
  if (live) return;
  const nextTouchAt = await nextTouchAfter(db, userId, lead.id, msg.stepNumber, now);
  await db
    .update(leads)
    .set({ outreachStatus: "sent", currentStep: msg.stepNumber, nextTouchAt })
    .where(and(eq(leads.userId, userId), eq(leads.id, lead.id)));
}

/** Undoes a skip while the lead has not been written to: the draft comes back as it was, for the lead's current address. */
export async function restoreSkipped(db: Db, userId: string, leadId: string, channel: Channel) {
  const lead = await db.query.leads.findFirst({ where: and(eq(leads.userId, userId), eq(leads.id, leadId)) });
  if (!lead) throw new DraftError("Lead not found");
  const mine = await db.query.messages.findMany({
    where: and(eq(messages.userId, userId), eq(messages.leadId, leadId), eq(messages.channel, channel), eq(messages.stepNumber, 0)),
    orderBy: [desc(messages.createdAt)],
  });
  const skipped = mine.find((m) => m.status === "rejected");
  if (!skipped || !DRAFTABLE.includes(lead.outreachStatus) || mine.some((m) => [...ACTIVE, "approved", "sent"].includes(m.status))) return null;
  const [row] = await db
    .update(messages)
    .set({ status: skipped.quality?.pass === false ? "flagged" : "drafted", toEmail: channel === "email" ? lead.email : null })
    .where(and(eq(messages.userId, userId), eq(messages.id, skipped.id)))
    .returning();
  await track(db, userId, "draft_restored", { messageId: skipped.id, channel });
  return row!;
}

/** D4: rejecting a draft rejects the lead with a reason (R7), so the next run learns from it. */
export async function rejectDraft(db: Db, userId: string, messageId: string, reason: string) {
  const { msg, lead } = await activeMessage(db, userId, messageId);
  await rejectLead(db, userId, lead.id, reason);
  await db
    .update(messages)
    .set({ status: "rejected" })
    .where(and(eq(messages.userId, userId), eq(messages.leadId, lead.id), inArray(messages.status, ACTIVE)));
  return msg.id;
}

/** After the last follow up, the lead closes this many days later if they have not replied. */
export const CLOSE_AFTER_DAYS = 7;

/**
 * V4: when the next touch is due after a message at this step is sent. Follow up days count from the first outreach,
 * and a follow up sent late still leaves at least a day before the next one.
 */
export async function nextTouchAfter(db: Db, userId: string, leadId: string, stepNumber: number, at: Date) {
  const day = 86_400_000;
  if (stepNumber >= 3) return new Date(at.getTime() + CLOSE_AFTER_DAYS * day);
  const strategy = await getStrategyOrDefault(db, userId);
  const next = strategy.find((s) => s.stepNumber === stepNumber + 1)!;
  const [first] = await db
    .select({ sentAt: messages.sentAt })
    .from(messages)
    .where(and(eq(messages.userId, userId), eq(messages.leadId, leadId), eq(messages.stepNumber, 0), eq(messages.status, "sent")))
    .orderBy(asc(messages.sentAt))
    .limit(1);
  const start = first?.sentAt ?? at;
  return new Date(Math.max(start.getTime() + next.delayDays * day, at.getTime() + day));
}

/** T4: the user marks a message they sent themselves, or Gmail sync finds it sent (T1). */
export async function markMessageSent(db: Db, userId: string, messageId: string, at = new Date(), gmailMessageId?: string) {
  const { msg, lead } = await activeMessage(db, userId, messageId);
  if (msg.status !== "approved") throw new DraftError("Only an approved message can be marked as sent");
  await db
    .update(messages)
    .set({ status: "sent", sentAt: at, gmailMessageId: gmailMessageId ?? msg.gmailMessageId })
    .where(and(eq(messages.userId, userId), eq(messages.id, msg.id)));
  // A lead that already replied or closed stays that way; otherwise the sequence clock starts
  // (or restarts) from the latest send at the lead's highest step.
  if (lead.outreachStatus !== "replied" && lead.outreachStatus !== "closed" && lead.outreachStatus !== "rejected") {
    const step = Math.max(lead.currentStep, msg.stepNumber);
    const nextTouchAt = await nextTouchAfter(db, userId, lead.id, step, at);
    await db
      .update(leads)
      .set({ outreachStatus: "sent", currentStep: step, lastOutreachAt: at, nextTouchAt })
      .where(and(eq(leads.userId, userId), eq(leads.id, lead.id)));
  }
  await track(db, userId, "message_sent_detected", { messageId: msg.id, channel: msg.channel, step: msg.stepNumber, manual: !gmailMessageId });
}

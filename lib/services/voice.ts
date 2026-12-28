import { and, eq } from "drizzle-orm";
import type { Db } from "@/db";
import { clients, users, voiceProfiles } from "@/db/schema";
import { runStep } from "@/lib/llm";
import { track } from "@/lib/analytics";
import { domainOf, emailAddress, FREEMAIL, isExternal } from "@/lib/domains";
import type { GoogleApi } from "@/lib/google";
import { getAccessToken } from "@/lib/google/tokens";
import { VoiceNotesSchema, type VoiceExample, type VoiceNotes } from "@/lib/types";
import { BASELINE_VOICE, PAST_DEFAULTS } from "@/prompts/baseline-voice";
import { voiceProfilePrompt } from "@/prompts/voice-profile";

export const VOICE_SHOW = 10;
/** V1: with fewer than this many examples, the app asks the user to paste some. */
export const VOICE_MIN = 5;
const MAX_THREADS = 60;

export type VoiceCandidate = {
  gmailMessageId: string;
  to: string;
  subject: string;
  body: string;
  sentAt: string;
  replyHours: number;
  words: number;
};

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

/**
 * V1: first outreach emails to external recipients in the last 6 months that got a reply,
 * ranked by how quickly they got a reply and how close they are to a typical cold email length.
 * Bodies are read for display only and stored only for the examples the user keeps.
 */
export async function findVoiceCandidates(db: Db, userId: string, google: GoogleApi): Promise<VoiceCandidate[]> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user) throw new Error("User not found");
  const token = await getAccessToken(db, userId, google);
  const me = user.email;
  const userDomain = domainOf(me);
  const clientDomains = new Set(
    (await db.query.clients.findMany({ where: eq(clients.userId, userId) })).map((c) => c.domain).filter(Boolean),
  );

  const sent = await google.searchMessages(token, "in:sent newer_than:6m", 300);
  const firstPerThread = new Map<string, (typeof sent)[number]>();
  for (const m of sent) {
    const to = m.to.map(domainOf);
    if (!to.length || !to.every((d) => isExternal(d, userDomain) && !FREEMAIL.has(d))) continue;
    if (to.some((d) => clientDomains.has(d))) continue;
    const prev = firstPerThread.get(m.threadId);
    if (!prev || prev.date > m.date) firstPerThread.set(m.threadId, m);
  }

  const out: VoiceCandidate[] = [];
  for (const m of [...firstPerThread.values()].slice(0, MAX_THREADS)) {
    const thread = await google.getThread(token, m.threadId);
    if (thread[0]?.id !== m.id) continue; // not the first message of the thread
    const reply = thread.find((t) => emailAddress(t.from) !== me && domainOf(t.from) !== userDomain && t.date > m.date);
    if (!reply) continue;
    const full = await google.getMessage(token, m.id);
    const body = full.body.trim();
    if (!body) continue;
    out.push({
      gmailMessageId: m.id,
      to: m.to[0] ?? "",
      subject: m.subject,
      body,
      sentAt: m.date,
      replyHours: (Date.parse(reply.date) - Date.parse(m.date)) / 3_600_000,
      words: wordCount(body),
    });
  }
  const score = (c: VoiceCandidate) => Math.min(c.replyHours, 24 * 14) / 24 + Math.abs(c.words - 90) / 30;
  return out.sort((a, b) => score(a) - score(b)).slice(0, VOICE_SHOW);
}

export function getVoiceProfile(db: Db, userId: string) {
  return db.query.voiceProfiles.findFirst({ where: eq(voiceProfiles.userId, userId) });
}

const sameText = (a: string | string[], b: string | string[]) =>
  JSON.stringify([a].flat().map((x) => x.trim())) === JSON.stringify([b].flat().map((x) => x.trim()));

/**
 * The user's notes, with today's baseline in every field that still holds an earlier baseline word for word. Saving the
 * quick setup or the Voice page copies the whole baseline, so those fields were never the user's own words.
 */
export function currentNotes(notes: VoiceNotes): VoiceNotes {
  const now = { ...notes };
  const refresh = <K extends keyof typeof PAST_DEFAULTS>(field: K) => {
    if (PAST_DEFAULTS[field]?.some((old) => sameText(old, notes[field]))) now[field] = BASELINE_VOICE[field];
  };
  (Object.keys(PAST_DEFAULTS) as (keyof typeof PAST_DEFAULTS)[]).forEach(refresh);
  return now;
}

/** Notes for a writing prompt: old defaults replaced by today's, and without the fields that are still a guess. */
export function confirmedNotes({ unconfirmed = [], ...notes }: VoiceNotes): VoiceNotes {
  const out = currentNotes(notes);
  for (const field of unconfirmed) delete out[field];
  return out;
}

async function upsertProfile(db: Db, userId: string, values: Omit<typeof voiceProfiles.$inferInsert, "userId">) {
  const existing = await getVoiceProfile(db, userId);
  if (existing) {
    await db.update(voiceProfiles).set(values).where(and(eq(voiceProfiles.userId, userId), eq(voiceProfiles.id, existing.id)));
  } else {
    await db.insert(voiceProfiles).values({ userId, ...values });
  }
  return (await getVoiceProfile(db, userId))!;
}

/**
 * V1, V3: learns structured voice notes from the examples the user kept (Gmail IDs re-read
 * from Gmail so only real sent mail is stored) or pasted.
 */
export async function learnVoice(
  db: Db,
  userId: string,
  google: GoogleApi,
  input: { gmailMessageIds?: string[]; pasted?: { subject?: string; body: string }[] },
) {
  const examples: VoiceExample[] = [];
  const ids = (input.gmailMessageIds ?? []).slice(0, VOICE_SHOW);
  if (ids.length) {
    const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
    const token = await getAccessToken(db, userId, google);
    for (const id of ids) {
      const m = await google.getMessage(token, id);
      if (emailAddress(m.from) !== user!.email) continue; // only the user's own sent mail
      examples.push({ subject: m.subject, body: m.body.trim(), to: m.to[0], sentAt: m.date, gmailMessageId: m.id, source: "gmail" });
    }
  }
  for (const p of input.pasted ?? []) {
    if (p.body.trim()) examples.push({ subject: p.subject?.trim() || undefined, body: p.body.trim(), source: "pasted" });
  }
  if (!examples.length) throw new Error("Keep or paste at least one example email");
  const kept = examples.slice(0, VOICE_SHOW);
  const { data } = await runStep(db, {
    userId,
    prompt: voiceProfilePrompt,
    vars: { examples: kept.map((e) => ({ subject: e.subject, body: e.body })) },
    schema: VoiceNotesSchema,
    tier: "sonnet",
  });
  const profile = await upsertProfile(db, userId, { mode: "learned", notes: data, examples: kept, hookText: null });
  await track(db, userId, "voice_saved", { mode: "learned", examples: kept.length, pasted: kept.filter((e) => e.source === "pasted").length });
  return profile;
}

/** V3, V5: the user corrects the notes, or saves their edit of the starter voice. */
export async function saveVoiceNotes(db: Db, userId: string, notes: VoiceNotes) {
  const parsed = VoiceNotesSchema.parse(notes);
  const existing = await getVoiceProfile(db, userId);
  if (!existing) {
    await upsertProfile(db, userId, { mode: "starter", notes: parsed });
    await track(db, userId, "voice_saved", { mode: "starter" });
    return;
  }
  await db.update(voiceProfiles).set({ notes: parsed }).where(and(eq(voiceProfiles.userId, userId), eq(voiceProfiles.id, existing.id)));
}

/** An approved draft counts as the user's own writing when they changed at least this many characters. */
export const EDIT_TO_LEARN = 15;

/**
 * D4: a draft the user rewrote before approving is their own writing. It is kept as a voice example, newest first,
 * so later drafts follow it. At most VOICE_SHOW examples are kept; the oldest edited example goes first.
 */
export async function learnFromEdit(db: Db, userId: string, ex: { subject: string | null; body: string }) {
  const body = ex.body.trim();
  if (!body) return;
  const existing = await getVoiceProfile(db, userId);
  const example: VoiceExample = { subject: ex.subject ?? undefined, body: body.slice(0, 4000), sentAt: new Date().toISOString(), source: "edited" };
  const examples = [example, ...(existing?.examples ?? [])];
  while (examples.length > VOICE_SHOW) {
    const oldestEdited = examples.map((e) => e.source).lastIndexOf("edited");
    examples.splice(oldestEdited > 0 ? oldestEdited : examples.length - 1, 1);
  }
  if (existing) {
    await db.update(voiceProfiles).set({ examples }).where(and(eq(voiceProfiles.userId, userId), eq(voiceProfiles.id, existing.id)));
  } else {
    await db.insert(voiceProfiles).values({ userId, mode: "starter", notes: null, examples });
  }
  await track(db, userId, "voice_learned_from_edit", { examples: examples.length });
}

/** V2: a free text hook idea instead of a learned voice. */
export async function saveHook(db: Db, userId: string, hookText: string) {
  const text = hookText.trim();
  if (text.length < 10) throw new Error("Describe the hook in a sentence or two");
  // Notes the user already saved are kept, so the hook is written in their voice.
  const profile = await upsertProfile(db, userId, { mode: "hook", hookText: text.slice(0, 2000) });
  await track(db, userId, "voice_saved", { mode: "hook" });
  return profile;
}

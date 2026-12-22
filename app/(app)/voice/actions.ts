"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { getGoogle } from "@/lib/google";
import type { VoiceNotes } from "@/lib/types";
import { findVoiceCandidates, learnVoice, saveHook, saveVoiceNotes, type VoiceCandidate } from "@/lib/services/voice";

type Result<T = undefined> = { ok: true; data?: T } | { ok: false; error: string };

async function attempt<T>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return { ok: false, error: (e as Error).message };
  }
}

export async function findCandidatesAction(): Promise<Result<VoiceCandidate[]>> {
  const { db, user } = await requireUser();
  return attempt(async () => findVoiceCandidates(db, user.id, await getGoogle()));
}

export async function learnVoiceAction(input: {
  gmailMessageIds?: string[];
  pasted?: { subject?: string; body: string }[];
}): Promise<Result> {
  const { db, user } = await requireUser();
  const res = await attempt(async () => {
    await learnVoice(db, user.id, await getGoogle(), input);
  });
  revalidatePath("/", "layout");
  return res as Result;
}

export async function saveNotesAction(notes: VoiceNotes): Promise<Result> {
  const { db, user } = await requireUser();
  const res = await attempt(() => saveVoiceNotes(db, user.id, notes));
  revalidatePath("/", "layout");
  return res as Result;
}

export async function saveHookAction(hookText: string): Promise<Result> {
  const { db, user } = await requireUser();
  const res = await attempt(async () => {
    await saveHook(db, user.id, hookText);
  });
  revalidatePath("/", "layout");
  return res as Result;
}

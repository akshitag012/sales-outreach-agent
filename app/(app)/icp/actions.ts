"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { users } from "@/db/schema";
import { enqueue } from "@/lib/jobs";
import { discardDraft, draftIcp, reviseIcp, sampleCompanies, saveIcp, setClientKept, type ReviseIcpSchema } from "@/lib/services/icp";
import type { z } from "zod";
import type { GapQuestion, IcpSections } from "@/lib/types";

export async function startDiscoveryAction() {
  const { db, user } = await requireUser();
  await db.update(users).set({ discoveryStatus: "running", discoveryError: null }).where(eq(users.id, user.id));
  await enqueue("discovery/requested", { userId: user.id });
  revalidatePath("/icp");
}

export async function toggleClientAction(formData: FormData) {
  const { db, user } = await requireUser();
  await setClientKept(db, user.id, String(formData.get("clientId")), formData.get("kept") === "true");
  revalidatePath("/icp");
}

export async function draftIcpAction(answers: GapQuestion[] = []): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await draftIcp(db, user.id, answers);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/icp");
  return {};
}

export async function saveIcpAction(input: {
  sections: IcpSections;
  gapQuestions: GapQuestion[];
  source: "discovery" | "questionnaire";
}): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await saveIcp(db, user.id, input);
  } catch (e) {
    return { error: (e as Error).message };
  }
  redirect("/icp?saved=1");
}

export async function sampleCompaniesAction(): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await sampleCompanies(db, user.id);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/icp");
  return {};
}

export async function reviseIcpAction(input: z.input<typeof ReviseIcpSchema>): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await reviseIcp(db, user.id, input);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/icp");
  return {};
}

export async function discardDraftAction() {
  const { db, user } = await requireUser();
  await discardDraft(db, user.id);
  redirect("/icp");
}

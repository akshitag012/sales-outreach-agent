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

export async function startDiscoveryAction(formData?: FormData) {
  const { db, user } = await requireUser();
  const focus = formData?.get("focus");
  await db
    .update(users)
    .set({
      discoveryStatus: "running",
      discoveryError: null,
      ...(typeof focus === "string" ? { discoveryFocus: focus.trim().slice(0, 500) || null } : {}),
    })
    .where(eq(users.id, user.id));
  await enqueue("discovery/requested", { userId: user.id });
  revalidatePath("/", "layout");
}

export async function toggleClientAction(formData: FormData) {
  const { db, user } = await requireUser();
  await setClientKept(db, user.id, String(formData.get("clientId")), formData.get("kept") === "true");
  revalidatePath("/", "layout");
}

export async function draftIcpAction(answers: GapQuestion[] = []): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await draftIcp(db, user.id, answers);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/", "layout");
  return {};
}

export async function saveIcpAction(input: {
  sections: IcpSections;
  gapQuestions: GapQuestion[];
  source: "discovery" | "questionnaire" | "setup";
}): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await saveIcp(db, user.id, input);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/", "layout");
  redirect("/icp?saved=1");
}

export async function sampleCompaniesAction(): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await sampleCompanies(db, user.id);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/", "layout");
  return {};
}

export async function reviseIcpAction(input: z.input<typeof ReviseIcpSchema>): Promise<{ error?: string }> {
  const { db, user } = await requireUser();
  try {
    await reviseIcp(db, user.id, input);
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/", "layout");
  return {};
}

export async function discardDraftAction() {
  const { db, user } = await requireUser();
  await discardDraft(db, user.id);
  revalidatePath("/", "layout");
  redirect("/icp");
}

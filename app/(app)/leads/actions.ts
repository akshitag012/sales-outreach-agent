"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { enqueue } from "@/lib/jobs";
import { createRun, rejectLead } from "@/lib/services/research";

export async function startRunAction() {
  const { db, user } = await requireUser();
  let runId: string;
  try {
    const run = await createRun(db, user.id);
    runId = run.id;
  } catch (e) {
    redirect(`/leads?error=${encodeURIComponent((e as Error).message)}`);
  }
  await enqueue("research/run.requested", { userId: user.id, runId });
  redirect(`/runs/${runId}`);
}

export async function rejectLeadAction(formData: FormData) {
  const { db, user } = await requireUser();
  await rejectLead(db, user.id, String(formData.get("leadId")), String(formData.get("reason") ?? ""));
  revalidatePath("/leads");
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { enqueue } from "@/lib/jobs";
import { createRun, rejectLead } from "@/lib/services/research";
import { markReplied, setAwayUntil } from "@/lib/services/tracking";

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

/** T4: the user marks a lead as replied (LinkedIn, or an email reply Gmail sync has not seen yet). */
export async function markRepliedAction(formData: FormData) {
  const { db, user } = await requireUser();
  await markReplied(db, user.id, String(formData.get("leadId")), new Date(), "manual");
  revalidatePath("/leads");
}

/** T6b: the user corrects an out of office return date, or ends the pause. */
export async function awayAction(formData: FormData) {
  const { db, user } = await requireUser();
  const end = formData.get("do") === "end";
  const until = String(formData.get("until") ?? "");
  if (!end && !until) return;
  await setAwayUntil(db, user.id, String(formData.get("leadId")), end ? null : until);
  revalidatePath("/leads");
}

"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { enqueue } from "@/lib/jobs";
import { getGoogle } from "@/lib/google";
import { exportToSheet, SHEET_FAILED, SheetPermissionError } from "@/lib/services/sheet-export";
import { createRun, rejectLead } from "@/lib/services/research";
import { markReplied, setAwayUntil } from "@/lib/services/tracking";

export async function startRunAction() {
  const { db, user } = await requireUser();
  let runId: string;
  try {
    const run = await createRun(db, user.id);
    runId = run.id;
  } catch (e) {
    revalidatePath("/", "layout");
    redirect(`/leads?error=${encodeURIComponent((e as Error).message)}`);
  }
  await enqueue("research/run.requested", { userId: user.id, runId });
  revalidatePath("/", "layout");
  redirect(`/runs/${runId}`);
}

export async function rejectLeadAction(formData: FormData) {
  const { db, user } = await requireUser();
  await rejectLead(db, user.id, String(formData.get("leadId")), String(formData.get("reason") ?? ""));
  revalidatePath("/", "layout");
}

/** E2: updates the user's sheet. The first export goes through Google's permission screen instead (see the Leads page). */
export async function exportSheetAction() {
  const { db, user } = await requireUser();
  let next = "/leads?sheet=done";
  try {
    await exportToSheet(db, user.id, await getGoogle());
  } catch (e) {
    console.error("Sheet export failed", (e as Error).message);
    next = `/leads?error=${encodeURIComponent(e instanceof SheetPermissionError ? e.message : SHEET_FAILED)}`;
  }
  revalidatePath("/", "layout");
  redirect(next);
}

/** T4: the user marks a lead as replied (LinkedIn, or an email reply Gmail sync has not seen yet). */
export async function markRepliedAction(formData: FormData) {
  const { db, user } = await requireUser();
  await markReplied(db, user.id, String(formData.get("leadId")), new Date(), "manual");
  revalidatePath("/", "layout");
}

/** T6b: the user corrects an out of office return date, or ends the pause. */
export async function awayAction(formData: FormData) {
  const { db, user } = await requireUser();
  const end = formData.get("do") === "end";
  const until = String(formData.get("until") ?? "");
  if (!end && !until) return;
  await setAwayUntil(db, user.id, String(formData.get("leadId")), end ? null : until);
  revalidatePath("/", "layout");
}

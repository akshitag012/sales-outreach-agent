"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { requestDrafts } from "@/lib/services/drafts";
import { advanceSequences, syncGmail } from "@/lib/services/tracking";

/** Checks Gmail and due follow ups now. Drafting runs as a job; no digest is emailed. */
export async function runDailyNowAction() {
  const { db, user } = await requireUser();
  await syncGmail(db, user.id, await getDeps());
  const { followUps } = await advanceSequences(db, user.id);
  const leadIds = await requestDrafts(db, user.id, followUps);
  if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
  revalidatePath("/dashboard");
}

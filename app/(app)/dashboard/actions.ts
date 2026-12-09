"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { users } from "@/db/schema";
import { requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { requestDrafts } from "@/lib/services/drafts";
import { advanceSequences, syncGmail } from "@/lib/services/tracking";

/** Checks Gmail and due follow ups now. Drafting runs as a job; the digest email only goes at 9 AM. */
export async function runDailyNowAction() {
  const { db, user } = await requireUser();
  await syncGmail(db, user.id, await getDeps());
  const { followUps } = await advanceSequences(db, user.id);
  const leadIds = await requestDrafts(db, user.id, followUps);
  if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
  revalidatePath("/dashboard");
}

/** The one-time offer on Home: yes turns the digest email on; either answer hides the offer. */
export async function answerDigestOfferAction(formData: FormData) {
  const { db, user } = await requireUser();
  await db
    .update(users)
    .set({ digestEmailEnabled: formData.get("answer") === "yes", digestEmailOffered: true })
    .where(eq(users.id, user.id));
  revalidatePath("/dashboard");
}

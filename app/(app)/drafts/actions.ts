"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { addFeedback, approveMessage, markMessageSent, rejectDraft, requestDrafts, skipMessage } from "@/lib/services/drafts";

// Whole app: the setup bar in the layout tracks the first approval.
const done = () => revalidatePath("/", "layout");

export async function approveAction(input: { messageId: string; subject: string | null; body: string }) {
  const { db, user } = await requireUser();
  try {
    await approveMessage(db, user.id, input.messageId, { subject: input.subject, body: input.body }, await getDeps());
  } catch (e) {
    return { error: (e as Error).message };
  }
  done();
  return {};
}

export async function feedbackAction(input: { messageId: string; text: string }) {
  const { db, user } = await requireUser();
  try {
    const leadIds = await addFeedback(db, user.id, input.messageId, input.text);
    if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
  } catch (e) {
    return { error: (e as Error).message };
  }
  done();
  return {};
}

export async function rejectDraftAction(formData: FormData) {
  const { db, user } = await requireUser();
  await rejectDraft(db, user.id, String(formData.get("messageId")), String(formData.get("reason") ?? ""));
  done();
}

export async function markSentAction(formData: FormData) {
  const { db, user } = await requireUser();
  await markMessageSent(db, user.id, String(formData.get("messageId")));
  done();
}

export async function draftLeadsAction(formData: FormData) {
  const { db, user } = await requireUser();
  const one = formData.get("leadId");
  const leadIds = await requestDrafts(db, user.id, one ? [String(one)] : undefined);
  if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
  done();
}

export async function skipAction(input: { messageId: string }) {
  const { db, user } = await requireUser();
  try {
    await skipMessage(db, user.id, input.messageId);
  } catch (e) {
    return { error: (e as Error).message };
  }
  done();
  return {};
}

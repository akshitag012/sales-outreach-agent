"use server";

import { revalidatePath } from "next/cache";
import { requireOutreach, requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { problemOf } from "@/lib/log";
import { countDrafts } from "@/lib/services/client-link";
import { addFeedback, approveMessage, markMessageSent, rejectDraft, requestDrafts, skipMessage } from "@/lib/services/drafts";

// `requireOutreach`: a client who came through their private link can do this too. `requireUser`: only someone signed in.

// Whole app: the setup bar in the layout tracks the first approval.
const done = () => revalidatePath("/", "layout");

export async function approveAction(input: { messageId: string; subject: string | null; body: string }) {
  const { db, user, visitor } = await requireOutreach("/");
  try {
    await approveMessage(db, user.id, input.messageId, { subject: input.subject, body: input.body }, await getDeps(), { saveToGmail: !visitor });
  } catch (e) {
    return { error: problemOf(e) };
  }
  done();
  return {};
}

export async function feedbackAction(input: { messageId: string; text: string }) {
  const { db, user, visitor } = await requireOutreach("/");
  try {
    const ask = () => addFeedback(db, user.id, input.messageId, input.text);
    const leadIds = visitor ? await countDrafts(db, user.id, "rewrite", ask) : await ask();
    if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
  } catch (e) {
    return { error: problemOf(e) };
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
  const { db, user } = await requireOutreach("/");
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
  const { db, user } = await requireOutreach("/");
  try {
    await skipMessage(db, user.id, input.messageId);
  } catch (e) {
    return { error: problemOf(e) };
  }
  done();
  return {};
}

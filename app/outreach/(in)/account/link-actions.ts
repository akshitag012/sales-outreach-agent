"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { problemOf } from "@/lib/log";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { canShare, removeLink, setLink } from "@/lib/services/client-link";

/** The client workspace that is open, when it is still the one the page shows: another may have been opened in a second window. */
async function openClient(shown: string) {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  if (role !== "admin" || !actingAs || user.id !== shown || !(await canShare(db, realUser.id, user))) return null;
  return { db, adminId: realUser.id, workspaceId: user.id };
}
const MOVED = "Another client is open now. Reload the page and try again.";

export async function saveLinkAction(input: { workspace: string; password: string }): Promise<{ error: string } | { error?: undefined; slug: string; version: number }> {
  const at = await openClient(input.workspace);
  if (!at) return { error: MOVED };
  try {
    const link = await setLink(at.db, at.adminId, at.workspaceId, String(input.password ?? ""));
    revalidatePath("/outreach/account");
    return link;
  } catch (e) {
    return { error: problemOf(e) };
  }
}

export async function removeLinkAction(input: { workspace: string }): Promise<{ error?: string }> {
  const at = await openClient(input.workspace);
  if (!at) return { error: MOVED };
  await removeLink(at.db, at.adminId, at.workspaceId);
  revalidatePath("/outreach/account");
  return {};
}

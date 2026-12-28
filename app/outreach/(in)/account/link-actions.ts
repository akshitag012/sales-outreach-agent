"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { problemOf } from "@/lib/log";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { canShare, removeLink, setLink } from "@/lib/services/client-link";

/** The client workspace that is open, or why its link cannot be changed. Another may have been opened in a second window. */
async function openClient(shown: string) {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  if (role !== "admin" || !actingAs || user.id !== shown) return { error: "Another client is open now. Reload the page and try again." };
  if (!(await canShare(db, user))) return { error: "This client now signs in with their own account, which has ended the link." };
  return { db, adminId: realUser.id, workspaceId: user.id };
}

export async function saveLinkAction(input: { workspace: string; password: string }): Promise<{ error: string } | { error?: undefined; slug: string; version: number }> {
  const at = await openClient(input.workspace);
  if (at.error !== undefined) return { error: at.error };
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
  if (at.error !== undefined) return { error: at.error };
  await removeLink(at.db, at.adminId, at.workspaceId);
  revalidatePath("/outreach/account");
  return {};
}

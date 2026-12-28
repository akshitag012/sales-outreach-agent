"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { OUTREACH_SIGN_IN } from "@/lib/roles";
import { removeLink, setLink } from "@/lib/services/client-link";

/**
 * The client workspace that is open, when this admin made it and it is still the one the page shows: another may have
 * been opened in a second window.
 */
async function openClient(shown: string) {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  if (role !== "admin" || !actingAs || user.createdBy !== realUser.id || user.id !== shown) return null;
  return { db, adminId: realUser.id, workspaceId: user.id };
}
const MOVED = "Another client is open now. Reload the page and try again.";

export async function saveLinkAction(input: { workspace: string; password: string }): Promise<{ error?: string }> {
  const at = await openClient(input.workspace);
  if (!at) return { error: MOVED };
  try {
    await setLink(at.db, at.adminId, at.workspaceId, String(input.password ?? ""));
  } catch (e) {
    return { error: (e as Error).message };
  }
  revalidatePath("/outreach/account");
  return {};
}

export async function removeLinkAction(input: { workspace: string }): Promise<{ error?: string }> {
  const at = await openClient(input.workspace);
  if (!at) return { error: MOVED };
  await removeLink(at.db, at.adminId, at.workspaceId);
  revalidatePath("/outreach/account");
  return {};
}

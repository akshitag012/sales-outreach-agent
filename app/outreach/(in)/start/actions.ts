"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect, unstable_rethrow } from "next/navigation";
import { requireUser } from "@/auth";
import { deleteAllUserData, getUser } from "@/db/queries/users";
import { getGoogle } from "@/lib/google";
import { enqueue } from "@/lib/jobs";
import { ACT_AS_COOKIE, OUTREACH_HOME, OUTREACH_PROFILE, OUTREACH_SIGN_IN, OUTREACH_START } from "@/lib/roles";
import { addClient, clientView, removeClient, updateClient, type ClientInput, type ClientView } from "@/lib/services/clients";
import { addTextDocument, removeDocument, requestBuild, saveInputs, saveProfile, startSearch, type InputsSchema, type ProfileInput } from "@/lib/services/quick-setup";
import { createWorkspace } from "@/lib/services/workspaces";
import type { DocumentKind } from "@/lib/types";
import { z } from "zod";

type Result<T = object> = ({ error?: undefined } & T) | { error: string };

/** A message the user can act on. Zod reports a list; its first line is the one to show. */
const say = (e: unknown) => (e instanceof z.ZodError ? (e.issues[0]?.message ?? "Check what you typed") : (e as Error).message);

async function attempt<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (e) {
    unstable_rethrow(e);
    return { error: say(e) };
  }
}

const refresh = () => {
  revalidatePath(OUTREACH_START);
  revalidatePath(OUTREACH_PROFILE);
  revalidatePath(OUTREACH_HOME);
};

/** The workspace a page shows, sent back with what was typed on it. */
type OnPage = { workspace?: string };

/**
 * The workspace to write to. An admin can open another client in a second tab; what was typed for the first client must
 * then not land in the second one's workspace.
 */
async function workspaceFor({ workspace }: OnPage) {
  const who = await requireUser(OUTREACH_SIGN_IN);
  if (workspace && workspace !== who.user.id) throw new Error("Another client was opened in a different tab, so this was not saved. Copy it, then reload this page.");
  return who;
}

/** Saves the company, website, notes and email choice as they stand. Called while the user types, too. */
export async function saveInputsAction(input: z.input<typeof InputsSchema> & OnPage): Promise<Result> {
  return attempt(async () => {
    const { db, user, actingAs } = await workspaceFor(input);
    // Only the owner of a mailbox may have it searched.
    await saveInputs(db, user.id, { ...input, useEmail: actingAs ? undefined : input.useEmail });
    return {};
  });
}

export async function addTextDocumentAction(input: { name: string; kind: DocumentKind; sizeBytes: number; text: string }): Promise<Result<{ id: string }>> {
  return attempt(async () => {
    const { db, user } = await requireUser(OUTREACH_SIGN_IN);
    const id = await addTextDocument(db, user.id, input);
    await enqueue("setup/document.added", { userId: user.id, documentId: id });
    refresh();
    return { id };
  });
}

export async function removeDocumentAction(input: { id: string }): Promise<Result> {
  return attempt(async () => {
    const { db, user } = await requireUser(OUTREACH_SIGN_IN);
    await removeDocument(db, user.id, input.id);
    refresh();
    return {};
  });
}

/** Saves the inputs and builds the client list and profile from everything added. */
export async function buildAction(input: z.input<typeof InputsSchema> & OnPage): Promise<Result> {
  return attempt(async () => {
    const { db, user, actingAs } = await workspaceFor(input);
    await saveInputs(db, user.id, { ...input, useEmail: input.useEmail && !actingAs });
    if (await requestBuild(db, user.id)) await enqueue("setup/requested", { userId: user.id });
    refresh();
    return {};
  });
}

/** Leads are compared again when the list changes; the job skips the ones already up to date. */
async function rematch(userId: string) {
  await enqueue("companies/requested", { userId });
}

export async function addClientAction(input: z.input<typeof ClientInput> & OnPage): Promise<Result<{ client: ClientView }>> {
  return attempt(async () => {
    const { db, user } = await workspaceFor(input);
    const client = clientView(await addClient(db, user.id, input));
    refresh();
    return { client };
  });
}

export async function updateClientAction(input: z.input<typeof ClientInput> & { id: string }): Promise<Result<{ client: ClientView }>> {
  return attempt(async () => {
    const { db, user } = await requireUser(OUTREACH_SIGN_IN);
    const client = clientView(await updateClient(db, user.id, input.id, input));
    refresh();
    return { client };
  });
}

export async function removeClientAction(input: { id: string }): Promise<Result> {
  return attempt(async () => {
    const { db, user } = await requireUser(OUTREACH_SIGN_IN);
    await removeClient(db, user.id, input.id);
    refresh();
    return {};
  });
}

/** Saves the checked profile. Leads already found are compared with the new list. */
export async function saveProfileAction(input: z.input<typeof ProfileInput> & OnPage): Promise<Result> {
  return attempt(async () => {
    const { db, user } = await workspaceFor(input);
    await saveProfile(db, user.id, input);
    await rematch(user.id);
    refresh();
    return {};
  });
}

/** Saves the checked profile and starts looking for leads, then shows the leads page as they come in. */
export async function findLeadsAction(input: z.input<typeof ProfileInput> & OnPage): Promise<{ error: string }> {
  try {
    const { db, user } = await workspaceFor(input);
    await saveProfile(db, user.id, input);
    const runId = await startSearch(db, user.id);
    await enqueue("research/run.requested", { userId: user.id, runId });
    refresh();
  } catch (e) {
    unstable_rethrow(e);
    return { error: say(e) };
  }
  redirect(OUTREACH_HOME);
}

/* ---------- Client workspaces, for admins ---------- */

async function open(id: string | null) {
  const jar = await cookies();
  if (id) jar.set(ACT_AS_COOKIE, id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 8 * 3600 });
  else jar.delete(ACT_AS_COOKIE);
}

/** Makes a separate workspace for a client and opens its setup. */
export async function newWorkspaceAction(input: { company: string; email?: string | null }): Promise<{ error: string }> {
  try {
    const { db, realUser, role } = await requireUser(OUTREACH_SIGN_IN);
    if (role !== "admin") throw new Error("Only an admin can add a client");
    await open(await createWorkspace(db, realUser.id, input));
  } catch (e) {
    unstable_rethrow(e);
    return { error: say(e) };
  }
  redirect(OUTREACH_START);
}

/** Switches to a workspace this admin made, or back to their own (id null). */
export async function openWorkspaceAction(input: { id: string | null }): Promise<void> {
  const { db, realUser, role } = await requireUser(OUTREACH_SIGN_IN);
  if (role !== "admin") return;
  const target = input.id && /^[0-9a-f-]{36}$/i.test(input.id) ? await getUser(db, input.id) : undefined;
  await open(target && target.id !== realUser.id ? target.id : null);
  redirect(OUTREACH_HOME);
}

/** Deletes a client workspace with everything in it. Only one this admin made, and only while it is open. */
export async function deleteWorkspaceAction(formData: FormData): Promise<void> {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  if (role !== "admin" || !actingAs || user.createdBy !== realUser.id || formData.get("confirm") !== "DELETE") return;
  await deleteAllUserData(db, user.id, await getGoogle());
  await open(null);
  redirect(OUTREACH_HOME);
}

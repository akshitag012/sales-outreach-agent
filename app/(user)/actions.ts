"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { importConnections, inboxContactsAt, setWarmIntro, type InboxContact } from "@/lib/services/connections";
import { redraftLead } from "@/lib/services/drafts";
import { likeLead, rejectLead } from "@/lib/services/research";

type Result<T = object> = ({ error?: undefined } & T) | { error: string };
const refresh = () => revalidatePath("/today");

async function attempt<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (e) {
    return { error: (e as Error).message };
  }
}

/** A good fit: liked leads, with the note, steer the next research run toward similar companies. */
export async function likeLeadAction(input: { leadId: string; note: string }) {
  return attempt(async () => {
    const { db, user } = await requireUser();
    await likeLead(db, user.id, input.leadId, input.note);
    refresh();
    return {};
  });
}

/** Not a fit: the lead leaves the list and the reason steers the next run away from leads like it. */
export async function rejectLeadAction(input: { leadId: string; reason: string }) {
  return attempt(async () => {
    const { db, user } = await requireUser();
    await rejectLead(db, user.id, input.leadId, input.reason);
    refresh();
    return {};
  });
}

/** Saves a person the user and the lead both know, then rewrites the waiting drafts to mention them. */
export async function warmIntroAction(input: { leadId: string; name: string }) {
  return attempt(async () => {
    const { db, user } = await requireUser();
    await setWarmIntro(db, user.id, input.leadId, input.name);
    const leadIds = await redraftLead(db, user.id, input.leadId);
    if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
    refresh();
    return { redrafting: leadIds.length > 0 };
  });
}

/** People at the lead's company the user has emailed, from Gmail headers only. */
export async function inboxContactsAction(input: { leadId: string }): Promise<Result<{ people: InboxContact[] }>> {
  return attempt(async () => {
    const { db, user, actingAs } = await requireUser();
    // The user's own mailbox is theirs to search, never an admin's.
    if (actingAs) throw new Error("Only the owner of this workspace can search their Gmail.");
    const { google } = await getDeps();
    return { people: await inboxContactsAt(db, user.id, input.leadId, google) };
  });
}

/** Imports the user's own LinkedIn connections export (Connections.csv). */
export async function importConnectionsAction(formData: FormData) {
  return attempt(async () => {
    const file = formData.get("file");
    if (!(file instanceof File) || file.size === 0) throw new Error("Choose your Connections.csv file first");
    const { db, user } = await requireUser();
    const count = await importConnections(db, user.id, await file.text());
    revalidatePath("/today", "layout");
    return { count };
  });
}

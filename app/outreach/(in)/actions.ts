"use server";

import { revalidatePath } from "next/cache";
import { unstable_rethrow } from "next/navigation";
import { requireOutreach, requireUser } from "@/auth";
import { getDeps } from "@/lib/deps";
import { enqueue } from "@/lib/jobs";
import { problemOf } from "@/lib/log";
import { OUTREACH_HOME, OUTREACH_SIGN_IN } from "@/lib/roles";
import { countRewrite, draftTomorrow, RewritesUsedError } from "@/lib/services/client-link";
import { leadsToMatch } from "@/lib/services/client-match";
import { companiesWaiting } from "@/lib/services/company-profile";
import { importConnections, inboxContactsAt, setWarmIntro, type InboxContact } from "@/lib/services/connections";
import { approveMessage, redraftLead, requestDrafts, restoreSkipped } from "@/lib/services/drafts";
import { markGoodFit, markNotAFit } from "@/lib/services/lead-decision";
import { setLeadEmail } from "@/lib/services/lead-email";
import { markReplied } from "@/lib/services/tracking";
import { markAnswered } from "@/lib/services/user-view";

type Result<T = object> = ({ error?: undefined } & T) | { error: string };
const refresh = () => revalidatePath(OUTREACH_HOME);

async function attempt<T extends object>(fn: () => Promise<T>): Promise<Result<T>> {
  try {
    return await fn();
  } catch (e) {
    // Someone whose session has ended goes to the sign in page; that redirect is thrown, not an error to show.
    unstable_rethrow(e);
    return { error: problemOf(e) };
  }
}

/** For a client who has used the day's drafts: what they typed is saved, and null says that nothing is written for it today. */
const noneLeft = (e: unknown) => {
  if (e instanceof RewritesUsedError) return null;
  throw e;
};

/** A good fit: liked leads, with the note, steer the next research run toward similar companies. */
export async function likeLeadAction(input: { leadId: string; note: string }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    await markGoodFit(db, user.id, input.leadId, input.note);
    refresh();
    return {};
  });
}

/** Not a fit: outreach to the lead stops and the reason steers the next run away from leads like it. */
export async function rejectLeadAction(input: { leadId: string; reason: string }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    await markNotAFit(db, user.id, input.leadId, input.reason);
    refresh();
    return {};
  });
}

/** Approves an email without a Gmail draft. The user copies it, sends it from their own email app and marks it sent. */
export async function approveWithoutGmailAction(input: { messageId: string; subject: string; body: string }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    await approveMessage(db, user.id, input.messageId, { subject: input.subject, body: input.body }, await getDeps(), { saveToGmail: false });
    // Whole app: the setup bar on the setup pages tracks the first approval.
    revalidatePath("/", "layout");
    return {};
  });
}

/** The person replied where the app cannot see it: on LinkedIn, or to an email the user sent themselves. */
export async function repliedAction(input: { leadId: string }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    if (!(await markReplied(db, user.id, input.leadId, new Date(), "manual"))) throw new Error("This lead has changed. Reload the page to see where it stands.");
    refresh();
    return {};
  });
}

/** The user has answered a lead that replied. */
export async function answeredAction(input: { leadId: string }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    await markAnswered(db, user.id, input.leadId);
    refresh();
    return {};
  });
}

/** Writes the drafts of one lead, for example after the last attempt failed. */
export async function writeDraftsAction(input: { leadId: string }) {
  return attempt(async () => {
    const { db, user, visitor } = await requireOutreach();
    const ask = () => requestDrafts(db, user.id, [input.leadId]);
    const leadIds = visitor ? await countRewrite(db, user.id, ask) : await ask();
    if (leadIds.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
    refresh();
    return {};
  });
}

/** Brings back a first message the user chose not to send. */
export async function restoreDraftAction(input: { leadId: string; channel: "email" | "linkedin" }) {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    await restoreSkipped(db, user.id, input.leadId, input.channel);
    refresh();
    return {};
  });
}

/** Saves a person the user and the lead both know, then rewrites the waiting drafts to mention them. */
export async function warmIntroAction(input: { leadId: string; name: string }) {
  return attempt(async () => {
    const { db, user, visitor } = await requireOutreach();
    await setWarmIntro(db, user.id, input.leadId, input.name);
    const ask = () => redraftLead(db, user.id, input.leadId);
    const leadIds = visitor ? await countRewrite(db, user.id, ask).catch(noneLeft) : await ask();
    if (leadIds?.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
    refresh();
    return { redrafting: !!leadIds?.length, noneLeft: !leadIds };
  });
}

/** Saves the address the user chose or typed in, then writes the email draft the lead was missing. */
export async function setEmailAction(input: { leadId: string; email: string; source?: string }) {
  return attempt(async () => {
    const { db, user, visitor } = await requireOutreach();
    // The address is saved first. Only the draft that may follow counts.
    const counted: typeof requestDrafts = (...a) => countRewrite(db, user.id, () => requestDrafts(...a));
    const leadIds = await setLeadEmail(db, user.id, input.leadId, input, new Date(), visitor ? counted : requestDrafts).catch(noneLeft);
    if (!leadIds) await draftTomorrow(db, user.id, input.leadId);
    if (leadIds?.length) await enqueue("drafts/requested", { userId: user.id, leadIds });
    refresh();
    return { drafting: !!leadIds?.length, noneLeft: !leadIds };
  });
}

/** People at the lead's company the user has emailed, from Gmail headers only. */
export async function inboxContactsAction(input: { leadId: string }): Promise<Result<{ people: InboxContact[] }>> {
  return attempt(async () => {
    const { db, user, actingAs } = await requireUser(OUTREACH_SIGN_IN);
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
    const { db, user } = await requireUser(OUTREACH_SIGN_IN);
    const count = await importConnections(db, user.id, await file.text());
    revalidatePath(OUTREACH_HOME, "layout");
    return { count };
  });
}

/** Describes the companies of leads found before the app did this, and compares them with the client list. */
export async function describeCompaniesAction() {
  return attempt(async () => {
    const { db, user } = await requireOutreach();
    if ((await companiesWaiting(db, user.id)) || (await leadsToMatch(db, user.id, 1)).length) await enqueue("companies/requested", { userId: user.id });
    return {};
  });
}

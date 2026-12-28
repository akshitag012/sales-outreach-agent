"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireUser, signOut } from "@/auth";
import { users } from "@/db/schema";
import { deleteAllUserData, disconnectGoogle } from "@/db/queries/users";
import { encrypt } from "@/lib/crypto";
import { getGoogle } from "@/lib/google";
import { OUTREACH_SIGN_IN } from "@/lib/roles";

/** Only the owner of a workspace may disconnect its Gmail or delete it, never an admin setting it up. */
const OWNER_ONLY = "Only the owner of this workspace can do this. Stop setting it up first.";

export async function disconnectGoogleAction() {
  const { db, user, actingAs } = await requireUser();
  if (actingAs) throw new Error(OWNER_ONLY);
  await disconnectGoogle(db, user.id, await getGoogle());
  revalidatePath("/", "layout");
}

export async function deleteAllDataAction(formData: FormData) {
  if (formData.get("confirm") !== "DELETE") return;
  const { db, user, actingAs } = await requireUser();
  if (actingAs) throw new Error(OWNER_ONLY);
  await deleteAllUserData(db, user.id, await getGoogle());
  await signOut({ redirectTo: `${formData.get("from") === "outreach" ? OUTREACH_SIGN_IN : "/"}?deleted=1` });
}

const SENDER_NAME_MAX = 80;
const SIGNATURE_MAX = 300;

/** The name and signature drafts sign off with. An empty name is not saved; an empty signature clears it. */
export async function saveSenderAction(formData: FormData) {
  const name = String(formData.get("name") ?? "").trim().slice(0, SENDER_NAME_MAX);
  const signature = String(formData.get("signature") ?? "").replace(/\r\n/g, "\n").trim().slice(0, SIGNATURE_MAX);
  if (!name) return;
  const { db, user } = await requireUser();
  await db.update(users).set({ name, signature: signature || null }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  revalidatePath("/", "layout");
}

export async function saveTimeZoneAction(formData: FormData) {
  const tz = String(formData.get("timeZone") ?? "");
  if (!Intl.supportedValuesOf("timeZone").includes(tz) && tz !== "UTC") return;
  const { db, user } = await requireUser();
  await db.update(users).set({ timeZone: tz }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
}

export async function saveEnrichmentAction(formData: FormData) {
  const { db, user } = await requireUser();
  const provider = String(formData.get("provider") ?? "");
  const key = String(formData.get("apiKey") ?? "").trim();
  if (provider === "none") {
    await db.update(users).set({ enrichmentProvider: null, enrichmentKeyEnc: null }).where(eq(users.id, user.id));
  } else if ((provider === "apollo" || provider === "hunter") && key) {
    await db
      .update(users)
      .set({ enrichmentProvider: provider, enrichmentKeyEnc: encrypt(key) })
      .where(eq(users.id, user.id));
  }
  revalidatePath("/", "layout");
}

export async function saveLeadTargetAction(formData: FormData) {
  const n = Math.round(Number(formData.get("leadTarget")));
  if (!Number.isFinite(n) || n < 5 || n > 25) return;
  const { db, user } = await requireUser();
  await db.update(users).set({ leadTarget: n }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
}

export async function saveDailyRunAction(formData: FormData) {
  const { db, user } = await requireUser();
  await db.update(users).set({ dailyRunEnabled: formData.get("dailyRun") === "on" }).where(eq(users.id, user.id));
  revalidatePath("/", "layout");
}

/** T5: opt in or out of the daily digest email, sent from the user's own Gmail to themselves. */
export async function saveDigestEmailAction(formData: FormData) {
  const { db, user } = await requireUser();
  await db
    .update(users)
    .set({ digestEmailEnabled: formData.get("digestEmail") === "on", digestEmailOffered: true })
    .where(eq(users.id, user.id));
  revalidatePath("/", "layout");
  revalidatePath("/", "layout");
}

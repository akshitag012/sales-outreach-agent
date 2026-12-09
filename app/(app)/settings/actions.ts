"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { requireUser, signOut } from "@/auth";
import { users } from "@/db/schema";
import { deleteAllUserData, disconnectGoogle } from "@/db/queries/users";
import { getGoogle } from "@/lib/google";

export async function disconnectGoogleAction() {
  const { db, user } = await requireUser();
  await disconnectGoogle(db, user.id, await getGoogle());
  revalidatePath("/settings");
}

export async function deleteAllDataAction(formData: FormData) {
  if (formData.get("confirm") !== "DELETE") return;
  const { db, user } = await requireUser();
  await deleteAllUserData(db, user.id, await getGoogle());
  await signOut({ redirectTo: "/?deleted=1" });
}

export async function saveTimeZoneAction(formData: FormData) {
  const tz = String(formData.get("timeZone") ?? "");
  if (!Intl.supportedValuesOf("timeZone").includes(tz) && tz !== "UTC") return;
  const { db, user } = await requireUser();
  await db.update(users).set({ timeZone: tz }).where(eq(users.id, user.id));
  revalidatePath("/settings");
}

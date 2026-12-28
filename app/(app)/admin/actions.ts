"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { getUser } from "@/db/queries/users";
import { track } from "@/lib/analytics";
import { ACT_AS_COOKIE, OUTREACH_HOME } from "@/lib/roles";

/** An admin opens a user's workspace to set it up. Ignored for anyone who is not an admin. */
export async function actAsAction(formData: FormData) {
  const { db, realUser, role } = await requireUser();
  if (role !== "admin") return;
  const target = String(formData.get("userId") ?? "");
  const other = /^[0-9a-f-]{36}$/i.test(target) ? await getUser(db, target) : undefined;
  if (!other) return;
  const jar = await cookies();
  if (other.id === realUser.id) jar.delete(ACT_AS_COOKIE);
  else jar.set(ACT_AS_COOKIE, other.id, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 8 * 3600 });
  // Recorded in the admin's own audit trail and in the workspace being changed.
  await track(db, realUser.id, "admin_opened_workspace", { userId: other.id });
  if (other.id !== realUser.id) await track(db, other.id, "admin_opened_workspace", { by: realUser.email });
  redirect(String(formData.get("to") ?? "") === "outreach" ? OUTREACH_HOME : "/setup");
}

export async function stopActingAction() {
  (await cookies()).delete(ACT_AS_COOKIE);
  redirect("/admin");
}

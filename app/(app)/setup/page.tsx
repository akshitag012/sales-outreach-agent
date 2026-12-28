import { redirect } from "next/navigation";
import { requireUser } from "@/auth";
import { OUTREACH_HOME } from "@/lib/roles";
import { setupSteps } from "@/lib/services/setup";

/** Sends the user to the one setup task left to do, or Home once setup is finished. */
export default async function SetupPage() {
  const { db, user, role } = await requireUser();
  if (role === "user") redirect(OUTREACH_HOME);
  const next = (await setupSteps(db, user.id)).find((s) => !s.done);
  redirect(next ? next.href : "/dashboard");
}

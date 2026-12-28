import { NextResponse, type NextRequest } from "next/server";
import { auth, clientVisit, requireOutreach } from "@/auth";
import { getEmailOnPage } from "@/lib/links";
import { findLeadEmail } from "@/lib/services/lead-email";

/**
 * Looks for a published email address for one lead (Outreach AI's "Find email"). Nothing is saved here.
 * A route and not a server action: the browser sends server actions one at a time, so a search would hold up every other button.
 */
export async function POST(req: NextRequest) {
  const session = await auth();
  const visit = session?.user?.id ? null : await clientVisit();
  if (!session?.user?.id && (!visit || "ended" in visit)) return NextResponse.json({ error: "Sign in again to search." }, { status: 401 });
  const { db, user } = await requireOutreach("/");
  const { leadId } = (await req.json().catch(() => ({}))) as { leadId?: unknown };
  if (typeof leadId !== "string" || !/^[0-9a-f-]{36}$/i.test(leadId)) return NextResponse.json({ error: "Lead not found" }, { status: 400 });
  try {
    return NextResponse.json({ found: await findLeadEmail(db, user.id, leadId, { emailOnPage: getEmailOnPage() }) });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 422 });
  }
}

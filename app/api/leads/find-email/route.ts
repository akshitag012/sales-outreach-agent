import { NextResponse, type NextRequest } from "next/server";
import { clientVisit, requireOutreach, signedInUser } from "@/auth";
import { getEmailOnPage } from "@/lib/links";
import { problemOf } from "@/lib/log";
import { countLookup } from "@/lib/services/client-link";
import { findLeadEmail } from "@/lib/services/lead-email";

/**
 * Looks for a published email address for one lead (Outreach AI's "Find email"). Nothing is saved here.
 * A route and not a server action: the browser sends server actions one at a time, so a search would hold up every other button.
 */
export async function POST(req: NextRequest) {
  const visit = await clientVisit();
  if (visit ? "ended" in visit : !(await signedInUser())) return NextResponse.json({ error: "Sign in again to search." }, { status: 401 });
  const { db, user, visitor } = await requireOutreach("/");
  const { leadId } = (await req.json().catch(() => ({}))) as { leadId?: unknown };
  if (typeof leadId !== "string" || !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(leadId)) return NextResponse.json({ error: "Lead not found" }, { status: 400 });
  try {
    const look = () => findLeadEmail(db, user.id, leadId, { emailOnPage: getEmailOnPage() });
    return NextResponse.json({ found: visitor ? await countLookup(db, user.id, look) : await look() });
  } catch (e) {
    return NextResponse.json({ error: problemOf(e) }, { status: 422 });
  }
}

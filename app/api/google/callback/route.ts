import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { track } from "@/lib/analytics";
import { getGoogle } from "@/lib/google";
import { OUTREACH_HOME, OUTREACH_START } from "@/lib/roles";
import { saveConnection } from "@/lib/google/tokens";
import { exportToSheet, SHEET_FAILED, SheetPermissionError } from "@/lib/services/sheet-export";
import { users } from "@/db/schema";
import { eq } from "drizzle-orm";

export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/", req.url));
  const db = await getDb();
  const user = await getUser(db, session.user.id);
  if (!user) return NextResponse.redirect(new URL("/", req.url));

  const code = req.nextUrl.searchParams.get("code");
  const state = req.nextUrl.searchParams.get("state");
  // Base64url never holds a dot, so what follows one says why the user was sent to Google.
  const [expected, purpose] = (req.cookies.get("g_connect_state")?.value ?? "").split(".");
  const home = purpose === "sheet" ? "/leads" : purpose === "outreach" ? `${OUTREACH_HOME}/account` : purpose === "start" ? OUTREACH_START : "/connect";
  if (!code || !state || !expected || state !== expected) {
    return NextResponse.redirect(new URL(`${home}?error=${purpose === "sheet" ? encodeURIComponent("Google did not complete the connection. Please try again.") : "state"}`, req.url));
  }
  const google = await getGoogle();
  try {
    const tokens = await google.exchangeCode(code, new URL("/api/google/callback", req.url).toString());
    const email = await google.getUserEmail(tokens.accessToken);
    await saveConnection(db, user.id, tokens, email);
    // Prefill the sender name (and a signature, where one is suggested) only when the user has none yet.
    if (!user.name || !user.signature) {
      const hint = await google.getProfileName(tokens.accessToken).catch(() => ({ name: null, signature: null }));
      const set = { ...(!user.name && hint.name ? { name: hint.name } : {}), ...(!user.signature && hint.signature ? { signature: hint.signature } : {}) };
      if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, user.id));
    }
    await track(db, user.id, "google_connected", { scopes: tokens.scope });
  } catch (e) {
    console.error("Google connect failed", (e as Error).message);
    return NextResponse.redirect(new URL(`${home}?error=${purpose === "sheet" ? encodeURIComponent("Google did not complete the connection. Please try again.") : "exchange"}`, req.url));
  }
  let next = purpose === "outreach" ? OUTREACH_HOME : purpose === "start" ? `${OUTREACH_START}?gmail=connected` : "/setup";
  if (purpose === "sheet") {
    try {
      await exportToSheet(db, user.id, google);
      next = "/leads?sheet=done";
    } catch (e) {
      console.error("Sheet export failed", (e as Error).message);
      next = `/leads?error=${encodeURIComponent(e instanceof SheetPermissionError ? e.message : SHEET_FAILED)}`;
    }
  }
  const res = NextResponse.redirect(new URL(next, req.url));
  res.cookies.delete({ name: "g_connect_state", path: "/api/google/callback" });
  return res;
}

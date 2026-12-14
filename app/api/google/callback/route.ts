import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { getDb } from "@/db";
import { getUser } from "@/db/queries/users";
import { track } from "@/lib/analytics";
import { getGoogle } from "@/lib/google";
import { saveConnection } from "@/lib/google/tokens";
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
  const expected = req.cookies.get("g_connect_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return NextResponse.redirect(new URL("/connect?error=state", req.url));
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
    return NextResponse.redirect(new URL("/connect?error=exchange", req.url));
  }
  const res = NextResponse.redirect(new URL("/icp", req.url));
  res.cookies.delete({ name: "g_connect_state", path: "/api/google/callback" });
  return res;
}

import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { getGoogle } from "@/lib/google";

/** A2: second OAuth step, asking for Gmail and Calendar access. */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/", req.url));
  const state = randomBytes(24).toString("base64url");
  const google = await getGoogle();
  const url = google.authUrl({
    state,
    redirectUri: new URL("/api/google/callback", req.url).toString(),
    loginHint: session.user.email,
  });
  const res = NextResponse.redirect(url);
  res.cookies.set("g_connect_state", state, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/api/google/callback",
    maxAge: 600,
  });
  return res;
}

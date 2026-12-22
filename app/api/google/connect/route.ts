import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/auth";
import { getGoogle } from "@/lib/google";
import { SHEET_SCOPE } from "@/lib/google/types";

/** A2: second OAuth step, asking for Gmail and Calendar access. With ?for=sheet it also asks to create a sheet (E2). */
export async function GET(req: NextRequest) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.redirect(new URL("/", req.url));
  const state = randomBytes(24).toString("base64url");
  const forSheet = req.nextUrl.searchParams.get("for") === "sheet";
  const google = await getGoogle();
  const url = google.authUrl({
    state,
    redirectUri: new URL("/api/google/callback", req.url).toString(),
    loginHint: session.user.email,
    extraScopes: forSheet ? [SHEET_SCOPE] : [],
  });
  const res = NextResponse.redirect(url);
  res.cookies.set("g_connect_state", forSheet ? `${state}.sheet` : state, {
    httpOnly: true,
    sameSite: "lax",
    secure: req.nextUrl.protocol === "https:",
    path: "/api/google/callback",
    maxAge: 600,
  });
  return res;
}

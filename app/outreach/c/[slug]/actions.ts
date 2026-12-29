"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { leave } from "@/auth";
import { getDb } from "@/db";
import { CLIENT_LINK_COOKIE, clientLinkPath, OUTREACH_HOME, OUTREACH_SIGN_IN } from "@/lib/roles";
import { enterLink, linkBySlug, LOCK_MINUTES } from "@/lib/services/client-link";

const SAY = {
  wrong: "That password is not right. Check it and try again.",
  locked: `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes, or ask the person who sent you the link for a new password.`,
  gone: "This link no longer works. Ask the person who sent it for a new one.",
} as const;

/** The password a client types on the page of their private link. */
export async function enterLinkAction(slug: string, _before: { error?: string }, formData: FormData): Promise<{ error?: string }> {
  const r = await enterLink(await getDb(), String(slug), String(formData.get("password") ?? ""));
  if ("error" in r) return { error: SAY[r.error] };
  (await cookies()).set(CLIENT_LINK_COOKIE, r.token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    // Longer than the visit itself. The browser then still knows which password page to go back to once the visit has ended.
    maxAge: 400 * 86_400,
  });
  redirect(OUTREACH_HOME);
}

/** For someone signed in with an account of their own: signs them out and comes back to ask for the password. */
export async function signOutHereAction(slug: string) {
  await leave((await linkBySlug(await getDb(), String(slug))) ? clientLinkPath(String(slug)) : OUTREACH_SIGN_IN);
}

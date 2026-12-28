"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { CLIENT_LINK_COOKIE, OUTREACH_HOME } from "@/lib/roles";
import { enterLink, LOCK_MINUTES, VISIT_DAYS } from "@/lib/services/client-link";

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
    maxAge: VISIT_DAYS * 86_400,
  });
  redirect(OUTREACH_HOME);
}

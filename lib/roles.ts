import { isAdmin } from "@/lib/services/admin";

/**
 * Who sees what.
 * - admin (ADMIN_EMAILS): the setup pages for any workspace, pilot metrics, and the user view.
 * - self_setup (SELF_SETUP=1): sets up their own workspace, as before the user view existed.
 * - user: the user view only. An admin sets up their ICP, voice, follow ups and daily runs.
 */
export type Role = "admin" | "self_setup" | "user";

export function roleOf(email: string | null | undefined): Role {
  if (isAdmin(email)) return "admin";
  if (process.env.SELF_SETUP === "1") return "self_setup";
  return "user";
}

export const canSetUp = (r: Role) => r !== "user";

/** Outreach AI, the user view, has its own address with its own sign in page. */
export const OUTREACH_HOME = "/outreach";
export const OUTREACH_SIGN_IN = "/outreach/sign-in";
/** The quick setup: what the user adds, and the client list and profile built from it. */
export const OUTREACH_START = "/outreach/start";
export const OUTREACH_PROFILE = "/outreach/profile";
/** The original setup, one step at a time. It keeps its own addresses and its own menu. */
export const ORIGINAL_SETUP = "/setup";

/** Where someone goes after signing in on the main page. */
export const homeFor = (r: Role) => (canSetUp(r) ? "/setup" : OUTREACH_HOME);

/** Cookie holding the workspace an admin is setting up. Ignored for anyone who is not an admin. */
export const ACT_AS_COOKIE = "act_as";

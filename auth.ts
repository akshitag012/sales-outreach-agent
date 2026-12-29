import NextAuth, { type NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { mayUseApp } from "@/lib/access";
import { getUser, upsertUserOnSignIn } from "@/db/queries/users";
import { ACT_AS_COOKIE, CLIENT_LINK_COOKIE, clientLinkPath, OUTREACH_HOME, OUTREACH_SIGN_IN, roleOf } from "@/lib/roles";
import { visitOf } from "@/lib/services/client-link";

declare module "next-auth" {
  interface Session {
    user: { id: string; email: string; name?: string | null };
  }
}

/** Email-only sign in for local runs and Playwright. Never available in production. */
export const testLoginEnabled =
  process.env.AUTH_TEST_LOGIN === "1" && process.env.NODE_ENV !== "production";

const providers: NextAuthConfig["providers"] = [
  // A2: identity scopes only at sign in. Gmail and Calendar are requested on /connect.
  Google({ authorization: { params: { scope: "openid email profile" } } }),
];

if (testLoginEnabled) {
  providers.push(
    Credentials({
      id: "test-login",
      name: "Test login",
      credentials: { email: {}, name: {} },
      authorize(credentials) {
        const email = String(credentials?.email ?? "").trim();
        if (!email.includes("@")) return null;
        return { id: email, email, name: String(credentials?.name ?? "") || null };
      },
    }),
  );
}

/** The sign in page the person came from. Auth.js keeps the address they were going to in this cookie. */
export async function signInPage(): Promise<"/" | typeof OUTREACH_SIGN_IN> {
  const to = (await cookies()).getAll().find((c) => c.name.endsWith("authjs.callback-url"))?.value ?? "";
  return URL.canParse(to, "http://x") && new URL(to, "http://x").pathname.startsWith(OUTREACH_HOME) ? OUTREACH_SIGN_IN : "/";
}

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  providers,
  pages: { signIn: "/" },
  callbacks: {
    async signIn({ user }) {
      return mayUseApp(user.email) ? true : `${await signInPage()}?denied=1`;
    },
    async jwt({ token, user }) {
      // Taking someone off the list also ends the session they already have.
      if (!mayUseApp(user?.email ?? token.email)) return null;
      if (user?.email) {
        const db = await getDb();
        const { id } = await upsertUserOnSignIn(db, { email: user.email, name: user.name });
        token.uid = id;
      }
      return token;
    },
    async session({ session, token }) {
      if (token.uid) session.user.id = token.uid as string;
      return session;
    },
  },
});

/**
 * Returns the workspace to act on, or redirects to the landing page.
 * `user` is the workspace: the signed in user's own, or, for an admin who opened another workspace to set it up,
 * that user's. Every query filters by `user.id`. `realUser` is always the person signed in.
 * `signInPath` is where someone who is not signed in goes: the main page, or the Outreach AI sign in page.
 */
export async function requireUser(signInPath: "/" | typeof OUTREACH_SIGN_IN = "/") {
  const session = await auth();
  const uid = session?.user?.id;
  if (!uid) redirect(signInPath);
  const db = await getDb();
  const realUser = await getUser(db, uid);
  // The JWT can outlive the row after Delete all my data.
  if (!realUser) redirect(signInPath);
  const role = roleOf(realUser.email);
  if (role === "admin") {
    const target = (await cookies()).get(ACT_AS_COOKIE)?.value;
    if (target && /^[0-9a-f-]{36}$/i.test(target) && target !== realUser.id) {
      const other = await getUser(db, target);
      if (other) return { db, user: other, realUser, role, actingAs: true as const };
    }
  }
  return { db, user: realUser, realUser, role, actingAs: false as const };
}

/** The user who is signed in, if any. A session can outlive the user's row after Delete all my data. */
export async function signedInUser() {
  const uid = (await auth())?.user?.id;
  return uid ? ((await getUser(await getDb(), uid)) ?? null) : null;
}

/** Signs out of all this browser has open here: the account, a client's workspace, and the visit of a private link. */
export async function leave(to: string) {
  const jar = await cookies();
  jar.delete(ACT_AS_COOKIE);
  jar.delete(CLIENT_LINK_COOKIE);
  await signOut({ redirectTo: to });
}

/** The visit of a client who opened their private link and typed its password. Someone signed in with Google is never one. */
export async function clientVisit() {
  const cookie = (await cookies()).get(CLIENT_LINK_COOKIE)?.value;
  if (!cookie || (await signedInUser())) return null;
  const db = await getDb();
  const visit = await visitOf(db, cookie);
  if (!visit || "ended" in visit) return visit;
  const user = await getUser(db, visit.workspaceId);
  return user ? { db, user, slug: visit.slug } : { ended: visit.slug };
}

/**
 * Like `requireUser`, and also lets in a client who came through their private link. Only the leads page and what can be
 * done to a lead there use it. Everything else keeps `requireUser`, which sends such a visitor away.
 */
export async function requireOutreach(signInPath: "/" | typeof OUTREACH_SIGN_IN = OUTREACH_SIGN_IN) {
  const visit = await clientVisit();
  if (!visit) return { ...(await requireUser(signInPath)), visitor: null };
  if ("ended" in visit) redirect(clientLinkPath(visit.ended));
  const { db, user, slug } = visit;
  // The role with the fewest rights. It only decides what a page shows: no page or action takes it as permission.
  return { db, user, realUser: user, role: "user" as const, actingAs: false as const, visitor: { slug } };
}

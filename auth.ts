import NextAuth, { type NextAuthConfig } from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { mayUseApp } from "@/lib/access";
import { getUser, upsertUserOnSignIn } from "@/db/queries/users";
import { ACT_AS_COOKIE, roleOf } from "@/lib/roles";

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

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { strategy: "jwt" },
  providers,
  pages: { signIn: "/" },
  callbacks: {
    signIn({ user }) {
      return mayUseApp(user.email) ? true : "/?denied=1";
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
 */
export async function requireUser() {
  const session = await auth();
  const uid = session?.user?.id;
  if (!uid) redirect("/");
  const db = await getDb();
  const realUser = await getUser(db, uid);
  // The JWT can outlive the row after Delete all my data.
  if (!realUser) redirect("/");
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

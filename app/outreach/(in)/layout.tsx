import { cookies } from "next/headers";
import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { ACT_AS_COOKIE, canSetUp, ORIGINAL_SETUP, OUTREACH_HOME, OUTREACH_SIGN_IN } from "@/lib/roles";
import { hasNoSignIn, workspacesOf } from "@/lib/services/workspaces";
import { UserNav } from "./nav";
import { WorkspaceSwitcher } from "./switcher";

/** Header and frame for everyone signed in to Outreach AI. */
export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const { db, user, realUser, role, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  const admin = role === "admin";
  const workspaces = admin ? await workspacesOf(db, realUser.id) : [];
  const email = hasNoSignIn(user.email) ? null : user.email;
  // A workspace opened from the admin page was made by its own user, so it is not in the list.
  const client = actingAs ? (workspaces.find((w) => w.id === user.id) ?? { id: user.id, name: user.name ?? user.email, email }) : null;
  return (
    <>
      <header className="hd" data-client={actingAs || undefined} data-wide={canSetUp(role) || undefined}>
        <div className="hd-in">
          <Link href={OUTREACH_HOME} className="hd-mark" aria-label="Outreach AI, your leads">
            Outreach <b>AI</b>
          </Link>
          {admin && <WorkspaceSwitcher ownEmail={realUser.email} client={client} workspaces={workspaces} />}
          <UserNav />
          <div className="hd-end">
            {!canSetUp(role) && <span className="hd-email">{user.email}</span>}
            {canSetUp(role) && (
              <Link href={ORIGINAL_SETUP} className="hd-old" data-testid="original-setup">
                Original setup
              </Link>
            )}
            <form
              action={async () => {
                "use server";
                (await cookies()).delete(ACT_AS_COOKIE);
                await signOut({ redirectTo: OUTREACH_SIGN_IN });
              }}
            >
              <button className="qs-link" data-testid="sign-out">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <div className="frame">{children}</div>
    </>
  );
}

import { cookies } from "next/headers";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireOutreach, signOut } from "@/auth";
import { ACT_AS_COOKIE, canSetUp, CLIENT_LINK_COOKIE, clientLinkPath, ORIGINAL_SETUP, OUTREACH_HOME, OUTREACH_SHARE, OUTREACH_SIGN_IN } from "@/lib/roles";
import { linkBySlug } from "@/lib/services/client-link";
import { hasNoSignIn, workspacesOf } from "@/lib/services/workspaces";
import { UserNav } from "./nav";
import { WorkspaceSwitcher } from "./switcher";

/** What a client who came through their private link sees: whose leads these are, and the way out. */
async function VisitorHeader({ slug, company }: { slug: string; company: string }) {
  return (
    <header className="hd" data-testid="visitor-header">
      <div className="hd-in">
        <Link href={OUTREACH_HOME} className="hd-mark" aria-label="Outreach AI, your leads">
          Outreach <b>AI</b>
        </Link>
        <span className="hd-for">{company}</span>
        <div className="hd-end">
          <form
            action={async () => {
              "use server";
              (await cookies()).delete(CLIENT_LINK_COOKIE);
              redirect(clientLinkPath(slug));
            }}
          >
            <button className="qs-link" data-testid="sign-out">
              Sign out
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}

/** Header and frame for everyone in Outreach AI. */
export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const { db, user, realUser, role, actingAs, visitor } = await requireOutreach();
  if (visitor) {
    return (
      <>
        <VisitorHeader slug={visitor.slug} company={(await linkBySlug(db, visitor.slug))?.company ?? ""} />
        <div className="frame">{children}</div>
      </>
    );
  }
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
            {actingAs && user.createdBy === realUser.id && (
              <Link href={OUTREACH_SHARE} className="hd-old" data-testid="share">
                Share
              </Link>
            )}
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

import { cookies } from "next/headers";
import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { ACT_AS_COOKIE, OUTREACH_HOME, OUTREACH_SIGN_IN } from "@/lib/roles";
import { stopActingAction } from "../../(app)/admin/actions";
import { UserNav } from "./nav";

/** Header and frame for everyone signed in to Outreach AI. */
export default async function SignedInLayout({ children }: { children: React.ReactNode }) {
  const { user, realUser, actingAs } = await requireUser(OUTREACH_SIGN_IN);
  return (
    <>
      <header className="top">
        <div className="top-in pad">
          <Link href={OUTREACH_HOME} className="mark" aria-label="Outreach AI, your leads">
            <span className="mark-word">
              Outreach <span className="blue">AI</span>
            </span>
            <span className="mark-sub mono-sm">{user.name ?? user.email}</span>
          </Link>
          <UserNav />
          <form
            className="who"
            action={async () => {
              "use server";
              (await cookies()).delete(ACT_AS_COOKIE);
              await signOut({ redirectTo: OUTREACH_SIGN_IN });
            }}
          >
            <button className="linkbtn mono" data-testid="sign-out">
              Sign out
            </button>
          </form>
        </div>
      </header>
      {actingAs && (
        <form action={stopActingAction} className="notice pad" style={{ borderLeft: 0, borderRight: 0, borderTop: 0 }} data-testid="acting-as">
          <p className="body" style={{ fontSize: 15 }}>
            You are looking at {user.name ?? user.email}&apos;s view as {realUser.email}. Anything you do here changes their leads and drafts.
          </p>
          <button className="btn btn-sm btn-line">Back to my workspace</button>
        </form>
      )}
      <div className="frame">{children}</div>
    </>
  );
}

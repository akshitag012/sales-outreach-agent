import { Geist, Geist_Mono } from "next/font/google";
import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { canSetUp } from "@/lib/roles";
import { stopActingAction } from "../(app)/admin/actions";
import { UserNav } from "./nav";
import "./gs.css";

const geist = Geist({ subsets: ["latin"], weight: ["400", "500", "600"], variable: "--font-geist" });
const geistMono = Geist_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-geist-mono" });

/** The user view, in the GrowthStory AI design system (website variant). */
export default async function UserLayout({ children }: LayoutProps<"/">) {
  const { user, realUser, role, actingAs } = await requireUser();
  return (
    <div className={`gs ${geist.variable} ${geistMono.variable}`}>
      <header className="top">
        <div className="top-in pad">
          <Link href="/today" className="mark" aria-label="Today">
            <span className="mark-word">
              Outreach <span className="blue">AI</span>
            </span>
            <span className="mark-sub mono-sm">{user.name ?? user.email}</span>
          </Link>
          <UserNav />
          <div className="who">
            {canSetUp(role) && (
              <Link href="/setup" className="mono" style={{ textDecoration: "none" }} data-testid="to-setup">
                {role === "admin" ? "Admin" : "Setup"}
              </Link>
            )}
            <form
              action={async () => {
                "use server";
                await signOut({ redirectTo: "/" });
              }}
            >
              <button className="linkbtn mono" data-testid="sign-out">
                Sign out
              </button>
            </form>
          </div>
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
    </div>
  );
}

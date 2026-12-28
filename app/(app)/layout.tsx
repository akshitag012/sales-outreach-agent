import { cookies } from "next/headers";
import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { redirect } from "next/navigation";
import { Badge } from "@/components/ui";
import { gmailSimulated } from "@/lib/google/mode";
import { connectionState } from "@/lib/google/tokens";
import { ACT_AS_COOKIE, canSetUp, OUTREACH_HOME, OUTREACH_START } from "@/lib/roles";
import { stopActingAction } from "./admin/actions";
import { setupSteps, stepPath } from "@/lib/services/setup";
import { hasNoSignIn } from "@/lib/services/workspaces";
import { SetupBar } from "@/components/setup-bar";

const nav = [
  { href: "/dashboard", label: "Home" },
  { href: "/connect", label: "Connect" },
  { href: "/icp", label: "ICP" },
  { href: "/voice", label: "Voice" },
  { href: "/strategy", label: "Follow ups" },
  { href: "/leads", label: "Leads" },
  { href: "/drafts", label: "Drafts" },
  { href: "/settings", label: "Settings" },
];

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const { db, user, realUser, role, actingAs } = await requireUser();
  // Users without setup rights have Outreach AI only.
  if (!canSetUp(role)) redirect(OUTREACH_HOME);
  const [state, steps] = await Promise.all([connectionState(db, user.id), setupSteps(db, user.id)]);
  const accessEnded = state === "ended";

  async function logout() {
    "use server";
    (await cookies()).delete(ACT_AS_COOKIE);
    await signOut({ redirectTo: "/" });
  }

  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="border-b border-zinc-200 bg-white">
        <div className="mx-auto flex w-full max-w-6xl items-center gap-6 px-6 py-3">
          <Link href="/dashboard" className="font-semibold text-zinc-900">
            Outreach agent
          </Link>
          <nav className="flex flex-1 gap-1">
            {[...nav, { href: OUTREACH_HOME, label: "Outreach AI" }, ...(role === "admin" ? [{ href: "/admin", label: "Admin" }] : [])].map((n) => (
              <Link key={n.href} href={n.href} className="rounded px-2 py-1 text-sm text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900">
                {n.label}
              </Link>
            ))}
          </nav>
          {gmailSimulated() && (
            <span data-testid="simulated-gmail" title="Gmail and Calendar are sample data. Nothing reaches a real account.">
              <Badge tone="amber">Simulated Gmail</Badge>
            </span>
          )}
          <span className="text-sm text-zinc-500" data-testid="user-email">
            {realUser.email}
          </span>
          <Link href={OUTREACH_START} className="whitespace-nowrap rounded border border-zinc-300 px-2 py-1 text-sm text-zinc-700 hover:border-zinc-900 hover:text-zinc-900" data-testid="quick-setup">
            Quick setup
          </Link>
          <form action={logout}>
            <button className="text-sm text-zinc-600 hover:text-zinc-900">Sign out</button>
          </form>
        </div>
      </header>
      {actingAs && (
        <div className="border-b border-blue-200 bg-blue-50" data-testid="acting-as">
          <form action={stopActingAction} className="mx-auto flex w-full max-w-6xl items-center gap-3 px-6 py-2 text-sm text-blue-900">
            <span>
              You are setting up <strong>{user.name ?? (hasNoSignIn(user.email) ? "a client" : user.email)}</strong>&apos;s workspace{hasNoSignIn(user.email) ? "" : ` (${user.email})`}. Everything you change here is theirs. Their Gmail can only be connected by them.
            </span>
            <button className="ml-auto underline">Back to my workspace</button>
          </form>
        </div>
      )}
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">
        {accessEnded && (
          <p role="alert" className="mb-6 rounded-md bg-amber-50 p-3 text-sm text-amber-800" data-testid="reconnect-google">
            Google has ended the app&apos;s access to your Gmail and Calendar. Replies are not being checked and approved emails cannot become drafts.{" "}
            {/* A full page load: this address redirects to Google. */}
            <a href="/api/google/connect" className="font-medium underline">Reconnect</a>
          </p>
        )}
        <SetupBar steps={steps.map((s) => ({ ...s, path: stepPath(s) }))} />
        {children}
      </main>
    </div>
  );
}

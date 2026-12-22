import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { Badge } from "@/components/ui";
import { gmailSimulated } from "@/lib/google/mode";
import { connectionState } from "@/lib/google/tokens";
import { isAdmin } from "@/lib/services/admin";
import { setupSteps, stepPath } from "@/lib/services/setup";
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
  const { db, user } = await requireUser();
  const [state, steps] = await Promise.all([connectionState(db, user.id), setupSteps(db, user.id)]);
  const accessEnded = state === "ended";

  async function logout() {
    "use server";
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
            {[...nav, ...(isAdmin(user.email) ? [{ href: "/admin", label: "Admin" }] : [])].map((n) => (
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
            {user.email}
          </span>
          <form action={logout}>
            <button className="text-sm text-zinc-600 hover:text-zinc-900">Sign out</button>
          </form>
        </div>
      </header>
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

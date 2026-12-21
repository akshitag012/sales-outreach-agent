import Link from "next/link";
import { requireUser, signOut } from "@/auth";
import { Badge } from "@/components/ui";
import { gmailSimulated } from "@/lib/google/mode";
import { isAdmin } from "@/lib/services/admin";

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
  const { user } = await requireUser();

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
      <main className="mx-auto w-full max-w-6xl flex-1 px-6 py-8">{children}</main>
    </div>
  );
}

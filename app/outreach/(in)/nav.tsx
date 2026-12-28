"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { OUTREACH_HOME, OUTREACH_PROFILE, OUTREACH_START } from "@/lib/roles";

/** "Sending on LinkedIn" (/outreach/help/linkedin) was taken out of the menu on 28 Dec 2026. The page still works. */
const NAV = [
  { href: OUTREACH_HOME, label: "Leads" },
  { href: OUTREACH_PROFILE, label: "Who we look for", also: OUTREACH_START },
  { href: "/outreach/warm", label: "Warm paths" },
  { href: "/outreach/account", label: "Account" },
];

export function UserNav() {
  const path = usePathname();
  return (
    <nav className="hd-nav" aria-label="Main">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} aria-current={path === n.href ? "page" : path === n.also ? "true" : undefined}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

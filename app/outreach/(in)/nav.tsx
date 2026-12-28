"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

/** "Sending on LinkedIn" (/outreach/help/linkedin) was taken out of the menu on 28 Dec 2026. The page still works. */
const NAV = [
  { href: "/outreach", label: "Leads" },
  { href: "/outreach/warm", label: "Warm paths" },
  { href: "/outreach/account", label: "Account" },
];

export function UserNav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className="mono" aria-current={path === n.href ? "page" : undefined}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

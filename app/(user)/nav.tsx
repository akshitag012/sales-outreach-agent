"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const NAV = [
  { href: "/today", label: "Today" },
  { href: "/warm", label: "Warm paths" },
  { href: "/help/linkedin", label: "Sending on LinkedIn" },
  { href: "/account", label: "Account" },
];

export function UserNav() {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {NAV.map((n) => (
        <Link key={n.href} href={n.href} className="mono" aria-current={path.startsWith(n.href) ? "page" : undefined}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

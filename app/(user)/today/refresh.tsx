"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Refreshes the page every 8 seconds while drafts are being written. */
export function RefreshWhile({ on }: { on: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => router.refresh(), 8000);
    return () => clearInterval(t);
  }, [on, router]);
  return null;
}

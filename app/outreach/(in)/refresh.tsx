"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EVERY_MS = 4_000;
/** Whatever is still running after this long is not worth asking about every few seconds. */
const STOP_AFTER_MS = 15 * 60_000;

/** Refreshes the page while a search, a draft or a company lookup is running. */
export function RefreshWhile({ on }: { on: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!on) return;
    const until = Date.now() + STOP_AFTER_MS;
    const t = setInterval(() => {
      if (Date.now() > until) return clearInterval(t);
      // A tab in the background catches up once it is looked at again.
      if (!document.hidden) router.refresh();
    }, EVERY_MS);
    return () => clearInterval(t);
  }, [on, router]);
  return null;
}

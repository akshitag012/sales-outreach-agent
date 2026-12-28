"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

const EVERY_MS = 4_000;
/** Whatever is still running after this long is not worth asking about every few seconds. */
const STOP_AFTER_MS = 15 * 60_000;
/** For a page that waits for someone else to start the search. */
const WAIT_MS = 30_000;

/** Refreshes the page while a search, a draft or a company lookup is running. `waiting`: nothing runs yet, but it may start elsewhere. */
export function RefreshWhile({ on, waiting = false }: { on: boolean; waiting?: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!on && !waiting) return;
    const until = on ? Date.now() + STOP_AFTER_MS : Infinity;
    const t = setInterval(() => {
      if (Date.now() > until) return clearInterval(t);
      // A tab in the background catches up once it is looked at again.
      if (!document.hidden) router.refresh();
    }, on ? EVERY_MS : WAIT_MS);
    return () => clearInterval(t);
  }, [on, waiting, router]);
  return null;
}

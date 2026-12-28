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
    const start = Date.now();
    let last = start;
    const t = setInterval(() => {
      const now = Date.now();
      const slow = !on || now - start > STOP_AFTER_MS;
      if (slow && !waiting) return clearInterval(t);
      // A tab in the background catches up once it is looked at again.
      if (document.hidden || (slow && now - last < WAIT_MS)) return;
      last = now;
      router.refresh();
    }, EVERY_MS);
    return () => clearInterval(t);
  }, [on, waiting, router]);
  return null;
}

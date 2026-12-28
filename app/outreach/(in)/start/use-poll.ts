"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useTransition } from "react";

const EVERY_MS = 2500;
/** About ten minutes. A job that died must not keep an open tab asking all day. */
const ROUNDS = 200;

/** Refreshes the page's data while `on`. What the user typed lives in client state, so a refresh never touches it. */
export function usePoll(on: boolean) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const rounds = useRef(0);
  useEffect(() => {
    if (!on) {
      rounds.current = 0;
      return;
    }
    // The next round is planned when the last one is back, so slow answers never pile up.
    if (pending || rounds.current >= ROUNDS) return;
    const t = setTimeout(() => {
      rounds.current++;
      start(() => router.refresh());
    }, EVERY_MS);
    return () => clearTimeout(t);
  }, [on, pending, router]);
}

"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef } from "react";
import { describeCompaniesAction } from "./actions";
import { tried } from "./tried";

/** The search asks for its own companies when it ends. While it runs, the page waits a little so one job can take several. */
const WAIT_WHILE_SEARCHING_MS = 10_000;
/** The lookup starts after the answer is sent, so the page looks again until it shows. */
const LOOK_AGAIN_MS = [1_500, 5_000, 12_000];

/** Asks once for what the companies of `count` leads do, and once more only when leads without it are added. */
export function DescribeCompanies({ count, searching }: { count: number; searching: boolean }) {
  const router = useRouter();
  const asked = useRef(0);
  useEffect(() => {
    if (count <= asked.current) {
      asked.current = count;
      return;
    }
    let here = true;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const ask = async () => {
      asked.current = count;
      await tried(describeCompaniesAction);
      if (here) for (const ms of LOOK_AGAIN_MS) timers.push(setTimeout(() => router.refresh(), ms));
    };
    timers.push(setTimeout(ask, searching ? WAIT_WHILE_SEARCHING_MS : 0));
    return () => {
      here = false;
      timers.forEach(clearTimeout);
    };
  }, [count, searching, router]);
  return null;
}

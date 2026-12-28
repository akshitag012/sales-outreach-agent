import { after } from "next/server";
import { inngest, inngestEnabled } from "@/jobs/client";
import type { JobEvents } from "@/jobs/handlers";
import { reasonForLog } from "@/lib/log";

/** Runs work after the response is sent (in-process fallback when Inngest is not configured). */
export function runAfterResponse(label: string, fn: () => Promise<unknown>) {
  after(async () => {
    try {
      await fn();
    } catch (e) {
      console.error(`Background job ${label} failed`, reasonForLog(e));
    }
  });
}

/** Starts a job: through Inngest when configured, otherwise in process after the response. */
export async function enqueue<K extends keyof JobEvents>(name: K, data: JobEvents[K]) {
  if (inngestEnabled()) {
    await inngest.send({ name, data });
    return;
  }
  const { handlers } = await import("@/jobs/handlers");
  runAfterResponse(name, () => (handlers[name] as (d: JobEvents[K]) => Promise<unknown>)(data));
}

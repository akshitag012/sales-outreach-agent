import { after } from "next/server";

/**
 * Runs work after the response is sent. Long jobs (research, drafting, sync) move to
 * Inngest in M4; this helper is for work started from a request that the page then polls.
 */
export function runAfterResponse(label: string, fn: () => Promise<unknown>) {
  after(async () => {
    try {
      await fn();
    } catch (e) {
      console.error(`Background job ${label} failed`, (e as Error).message);
    }
  });
}

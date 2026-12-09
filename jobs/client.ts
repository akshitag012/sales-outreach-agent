import { Inngest } from "inngest";

export const inngest = new Inngest({ id: "sales-outreach-agent" });

/** Inngest is used when it is configured; otherwise jobs run in process after the response. */
export function inngestEnabled() {
  return !!(process.env.INNGEST_EVENT_KEY || process.env.INNGEST_DEV);
}

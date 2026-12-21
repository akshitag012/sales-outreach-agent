import { PostHog } from "posthog-node";
import type { Db } from "@/db";
import { events } from "@/db/schema";

/** PRD observability: the PostHog event names. */
export type AnalyticsEvent =
  | "signed_up"
  | "google_connected"
  | "icp_saved"
  | "icp_samples_shown"
  | "icp_revised"
  | "digest_emailed"
  | "digest_email_refused"
  | "voice_saved"
  | "run_completed"
  | "lead_rejected"
  | "draft_approved"
  | "gmail_draft_created"
  | "message_sent_detected"
  | "reply_detected"
  | "leads_exported_to_sheet";

let client: PostHog | null | undefined;
function posthog(): PostHog | null {
  if (client !== undefined) return client;
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  client = key
    ? new PostHog(key, { host: process.env.NEXT_PUBLIC_POSTHOG_HOST, flushAt: 1, flushInterval: 0 })
    : null;
  return client;
}

/**
 * Records an event in the `events` audit table and sends it to PostHog when configured.
 * PostHog failures never break the request.
 */
export async function track(
  db: Db,
  userId: string,
  type: AnalyticsEvent | (string & {}),
  payload: Record<string, unknown> = {},
) {
  await db.insert(events).values({ userId, type, payload });
  try {
    posthog()?.capture({ distinctId: userId, event: type, properties: payload });
  } catch {
    // analytics is best effort
  }
}

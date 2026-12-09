/**
 * The one client module for Google APIs. Every Google call goes through `getGoogle()`
 * so tests can replace it with recorded fixtures (USE_FIXTURES=1 or setGoogle()).
 */
import type { GoogleApi } from "./types";
import { liveGoogle } from "./live";

export type * from "./types";

const g = globalThis as unknown as { __google?: GoogleApi };

export function setGoogle(api: GoogleApi | undefined) {
  g.__google = api;
}

export async function getGoogle(): Promise<GoogleApi> {
  if (g.__google) return g.__google;
  if (process.env.USE_FIXTURES === "1") {
    const { fixtureGoogle } = await import("./fixture");
    g.__google = fixtureGoogle();
    return g.__google;
  }
  return liveGoogle;
}

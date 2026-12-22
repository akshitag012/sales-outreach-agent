/**
 * R8: email lookup through one provider interface, using the user's own key.
 * R4: an address is only ever returned with its source. Nothing here builds an address from a pattern.
 */
import type { users } from "@/db/schema";
import { decrypt } from "@/lib/crypto";
import { apolloProvider } from "./apollo";
import { hunterProvider } from "./hunter";

export type EmailLookupInput = { firstName: string; lastName: string; domain: string; company: string };
/** linkedinUrl: the profile URL the provider returned with the person (Apollo), a second LinkedIn source (R5). */
export type EmailLookup = { email: string | null; linkedinUrl?: string | null; source: "apollo" | "hunter" } | null;

export interface EnrichmentProvider {
  name: "apollo" | "hunter";
  findEmail(input: EmailLookupInput): Promise<EmailLookup>;
}

export const PROVIDERS = {
  apollo: apolloProvider,
  hunter: hunterProvider,
} as const;

const g = globalThis as unknown as { __enrichment?: (name: "apollo" | "hunter", key: string) => EnrichmentProvider };

/** Replace provider construction, for tests and fixtures. */
export function setEnrichmentFactory(f: typeof g.__enrichment) {
  g.__enrichment = f;
}

export async function providerFor(user: typeof users.$inferSelect): Promise<EnrichmentProvider | null> {
  if (!user.enrichmentProvider || !user.enrichmentKeyEnc) return null;
  const key = decrypt(user.enrichmentKeyEnc);
  if (g.__enrichment) return g.__enrichment(user.enrichmentProvider, key);
  if (process.env.USE_FIXTURES === "1") {
    const { fixtureProvider } = await import("./fixture");
    return fixtureProvider(user.enrichmentProvider);
  }
  return PROVIDERS[user.enrichmentProvider](key);
}

export function splitName(full: string): { firstName: string; lastName: string } | null {
  const parts = full.trim().split(/\s+/);
  if (parts.length < 2) return null;
  return { firstName: parts[0]!, lastName: parts[parts.length - 1]! };
}

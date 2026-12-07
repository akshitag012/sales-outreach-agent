import type { EnrichmentProvider } from "./index";

/** Recorded-style provider answers keyed by person and domain. Unknown people return null. */
export const FIXTURE_DIRECTORY: Record<string, string> = {
  "anika rao@helio-health.test": "anika.rao@helio-health.test",
  "farhan ali@kitekart.test": "farhan@kitekart.test",
  "isha menon@ridgeline-learning.test": "isha.menon@ridgeline-learning.test",
};

export function fixtureProvider(name: "apollo" | "hunter"): EnrichmentProvider {
  return {
    name,
    async findEmail({ firstName, lastName, domain }) {
      const hit = FIXTURE_DIRECTORY[`${firstName} ${lastName}@${domain}`.toLowerCase()];
      return hit ? { email: hit, source: name } : null;
    },
  };
}

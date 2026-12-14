import type { EnrichmentProvider } from "./index";

/** Recorded-style provider answers keyed by person and domain. Unknown people return null. */
export const FIXTURE_DIRECTORY: Record<string, string> = {
  "anika rao@helio-health.test": "anika.rao@helio-health.test",
  "farhan ali@kitekart.test": "farhan@kitekart.test",
  "isha menon@ridgeline-learning.test": "isha.menon@ridgeline-learning.test",
};

/** Apollo also returns a LinkedIn URL for these people. */
export const FIXTURE_LINKEDIN: Record<string, string> = {
  "farhan ali@kitekart.test": "https://www.linkedin.com/in/farhan-ali-kitekart",
};

export function fixtureProvider(name: "apollo" | "hunter"): EnrichmentProvider {
  return {
    name,
    async findEmail({ firstName, lastName, domain }) {
      const key = `${firstName} ${lastName}@${domain}`.toLowerCase();
      const email = FIXTURE_DIRECTORY[key] ?? null;
      const linkedinUrl = name === "apollo" ? (FIXTURE_LINKEDIN[key] ?? null) : null;
      return email || linkedinUrl ? { email, linkedinUrl, source: name } : null;
    },
  };
}

import type { EnrichmentProvider } from "./index";

/** Apollo People Match. Costs 1 credit per email found. */
export function apolloProvider(apiKey: string): EnrichmentProvider {
  return {
    name: "apollo",
    async findEmail({ firstName, lastName, domain, company }) {
      const res = await fetch("https://api.apollo.io/api/v1/people/match", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Cache-Control": "no-cache", "x-api-key": apiKey },
        body: JSON.stringify({
          first_name: firstName,
          last_name: lastName,
          organization_name: company,
          domain,
          reveal_personal_emails: false,
        }),
      });
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Apollo lookup failed with HTTP ${res.status}`);
      const json = (await res.json()) as {
        person?: { email?: string | null; email_status?: string | null; linkedin_url?: string | null };
      };
      const raw = json.person?.email;
      const email = !raw || raw.includes("email_not_unlocked") || json.person?.email_status === "unavailable" ? null : raw.toLowerCase();
      const linkedinUrl = json.person?.linkedin_url && /linkedin\.com\/in\//i.test(json.person.linkedin_url) ? json.person.linkedin_url : null;
      if (!email && !linkedinUrl) return null;
      return { email, linkedinUrl, source: "apollo" };
    },
  };
}

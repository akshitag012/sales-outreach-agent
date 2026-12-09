import type { EnrichmentProvider } from "./index";

/** Hunter Email Finder. */
export function hunterProvider(apiKey: string): EnrichmentProvider {
  return {
    name: "hunter",
    async findEmail({ firstName, lastName, domain }) {
      const p = new URLSearchParams({ domain, first_name: firstName, last_name: lastName, api_key: apiKey });
      const res = await fetch(`https://api.hunter.io/v2/email-finder?${p}`);
      if (res.status === 404) return null;
      if (!res.ok) throw new Error(`Hunter lookup failed with HTTP ${res.status}`);
      const json = (await res.json()) as { data?: { email?: string | null; score?: number | null } };
      const email = json.data?.email;
      if (!email) return null;
      return { email: email.toLowerCase(), source: "hunter" };
    },
  };
}

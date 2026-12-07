/** Email and domain helpers shared by discovery, voice and research. */

export const FREEMAIL = new Set([
  "gmail.com", "googlemail.com", "yahoo.com", "yahoo.co.in", "outlook.com", "hotmail.com", "live.com",
  "icloud.com", "me.com", "aol.com", "proton.me", "protonmail.com", "rediffmail.com", "zoho.com",
]);

/** Notification senders that are never clients or prospects. */
export const SYSTEM_DOMAINS = new Set([
  "google.com", "calendar.google.com", "docusign.net", "substack.com", "linkedin.com", "slack.com",
  "notion.so", "zoom.us", "calendly.com", "github.com", "stripe.com",
]);

export function emailAddress(header: string): string {
  const m = header.match(/<([^>]+)>/);
  return (m?.[1] ?? header).trim().toLowerCase();
}

export function domainOf(emailOrHeader: string): string {
  const e = emailAddress(emailOrHeader);
  return e.slice(e.lastIndexOf("@") + 1);
}

/** Registrable-ish domain: strips www. and common subdomains of the input URL or host. */
export function normalizeDomain(input: string | null | undefined): string | null {
  if (!input) return null;
  let host = input.trim().toLowerCase();
  try {
    if (host.includes("://")) host = new URL(host).hostname;
  } catch {
    return null;
  }
  host = host.replace(/^www\./, "").split("/")[0]!;
  return host || null;
}

export function isExternal(domain: string, userDomain: string) {
  return domain !== userDomain && !FREEMAIL.has(domain) && !SYSTEM_DOMAINS.has(domain);
}

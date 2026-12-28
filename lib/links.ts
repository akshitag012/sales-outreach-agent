/** Checks that an evidence link resolves (M4 acceptance: every reason link returns HTTP 200). */

export function isLinkedIn(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "linkedin.com" || host.endsWith(".linkedin.com") || host === "lnkd.in";
  } catch {
    return false;
  }
}

const HOPS = 5;

/** A public web page the app may request: http or https, not LinkedIn (R5), not an IP address or a private host. */
function mayRequest(url: string) {
  if (!URL.canParse(url) || isLinkedIn(url)) return false;
  const { protocol, hostname } = new URL(url);
  return /^https?:$/.test(protocol) && hostname.includes(".") && !/^[\d.]+$|^\[|\.(local|internal|localhost)$/.test(hostname);
}

/** Follows redirects one at a time, so each address is checked before it is requested. Null when one may not be. */
async function fetchPage(url: string, signal: AbortSignal): Promise<Response | null> {
  let at = url;
  for (let hop = 0; hop <= HOPS && mayRequest(at); hop++) {
    const res = await fetch(at, {
      redirect: "manual",
      signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; OutreachAgent/1.0; link check)" },
    });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!next) return res;
    await res.body?.cancel();
    at = new URL(next, at).toString();
  }
  return null;
}

export type UrlChecker = (url: string) => Promise<boolean>;

/** R5: never requests a LinkedIn page; such URLs are refused without a request. */
export const liveCheckUrl: UrlChecker = async (url) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetchPage(url, ctrl.signal);
    await res?.body?.cancel();
    return res?.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

const PAGE_BYTES = 2_000_000;

/**
 * True when the page prints this exact address. Used to check an email a search step reported before it is shown.
 * Same rule as above: a LinkedIn page is never requested.
 */
export type EmailOnPage = (url: string, email: string) => Promise<boolean>;

/** Cloudflare hides addresses from bots this way and shows them to people: the first byte is the key for the rest. */
function cloudflareEmail(hex: string) {
  const bytes = hex.match(/../g)!.map((h) => parseInt(h, 16));
  return String.fromCharCode(...bytes.slice(1).map((b) => b ^ bytes[0]!));
}

export const printsEmail = (html: string, email: string) => {
  const text = html
    .replace(/(?:data-cfemail="|email-protection#)((?:[0-9a-f]{2}){6,260})\b/gi, (_, hex: string) => ` ${cloudflareEmail(hex)} `)
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/%40/g, "@")
    .toLowerCase();
  const at = email.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  // Whole address only: "hr@x.in" is not printed on a page that shows "chr@x.in" or "hr@x.info".
  return new RegExp(`(^|[^a-z0-9._%+-])${at}(?![a-z0-9-]|\\.[a-z0-9])`).test(text);
};

export const liveEmailOnPage: EmailOnPage = async (url, email) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetchPage(url, ctrl.signal);
    if (res?.status !== 200 || !/^text\/|xhtml/.test(res.headers.get("content-type") ?? "") || !res.body) {
      await res?.body?.cancel();
      return false;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    for (let size = 0; size < PAGE_BYTES; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      html += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    return printsEmail(html, email);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const fixtureEmailOnPage: EmailOnPage = async (url) => !isLinkedIn(url) && !url.includes("/dead");

export const fixtureCheckUrl: UrlChecker = async (url) => !isLinkedIn(url) && !url.includes("/dead");

const g = globalThis as unknown as { __checkUrl?: UrlChecker };
const sampleData = () => process.env.USE_FIXTURES === "1" && process.env.LIVE_MODEL !== "1";
export function setUrlChecker(c: UrlChecker | undefined) {
  g.__checkUrl = c;
}
export function getUrlChecker(): UrlChecker {
  return g.__checkUrl ?? (sampleData() ? fixtureCheckUrl : liveCheckUrl);
}
export const getEmailOnPage = (): EmailOnPage => (sampleData() ? fixtureEmailOnPage : liveEmailOnPage);

/** Normalises a URL for comparison: https, no www, no fragment, no tracking parameters, no trailing slash. */
export function normalizeUrl(url: string): string {
  try {
    const u = new URL(url.trim());
    u.hash = "";
    for (const k of [...u.searchParams.keys()]) if (k.startsWith("utm_")) u.searchParams.delete(k);
    u.hostname = u.hostname.replace(/^www\./, "");
    // Search engines sometimes list the http address of a page the model cites as https.
    if (u.protocol === "http:") u.protocol = "https:";
    return u.toString().replace(/\/$/, "");
  } catch {
    return url.trim();
  }
}

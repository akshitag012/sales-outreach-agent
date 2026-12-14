/** Checks that an evidence link resolves (M4 acceptance: every reason link returns HTTP 200). */

export function isLinkedIn(url: string) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "linkedin.com" || host.endsWith(".linkedin.com") || host === "lnkd.in";
  } catch {
    return false;
  }
}

export type UrlChecker = (url: string) => Promise<boolean>;

/** R5: never requests a LinkedIn page; such URLs are refused without a request. */
export const liveCheckUrl: UrlChecker = async (url) => {
  if (isLinkedIn(url) || !/^https?:\/\//.test(url)) return false;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    const res = await fetch(url, {
      method: "GET",
      redirect: "follow",
      signal: ctrl.signal,
      headers: { "User-Agent": "Mozilla/5.0 (compatible; OutreachAgent/1.0; link check)" },
    });
    await res.body?.cancel();
    return res.status === 200;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
};

export const fixtureCheckUrl: UrlChecker = async (url) => !isLinkedIn(url) && !url.includes("/dead");

const g = globalThis as unknown as { __checkUrl?: UrlChecker };
export function setUrlChecker(c: UrlChecker | undefined) {
  g.__checkUrl = c;
}
export function getUrlChecker(): UrlChecker {
  return g.__checkUrl ?? (process.env.USE_FIXTURES === "1" && process.env.LIVE_MODEL !== "1" ? fixtureCheckUrl : liveCheckUrl);
}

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

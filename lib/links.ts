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

/** The page's HTML and the address it was served from. Null when it cannot be read. */
async function readHtml(url: string, maxBytes: number): Promise<{ url: string; html: string } | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 10_000);
  try {
    const res = await fetchPage(url, ctrl.signal);
    if (res?.status !== 200 || !/^text\/|xhtml/.test(res.headers.get("content-type") ?? "") || !res.body) {
      await res?.body?.cancel();
      return null;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let html = "";
    for (let size = 0; size < maxBytes; ) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      html += decoder.decode(value, { stream: true });
    }
    await reader.cancel().catch(() => {});
    return { url: res.url || url, html };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export const liveEmailOnPage: EmailOnPage = async (url, email) => {
  const page = await readHtml(url, PAGE_BYTES);
  return !!page && printsEmail(page.html, email);
};

export type PageText = { url: string; text: string; /** The site's own "about" page, when this page links to one. */ aboutUrl: string | null; /** Its customers or case studies page. */ clientsUrl?: string | null };
/** The words on a public page. Null when it cannot be read. */
export type PageReader = (url: string) => Promise<PageText | null>;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "'", lsquo: "'", ldquo: '"', rdquo: '"', ndash: "-", mdash: "-", hellip: "..." };
const plain = (s: string) =>
  s
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
    .replace(/&([a-z]+);/gi, (all, n: string) => ENTITIES[n.toLowerCase()] ?? all)
    .replace(/\s+/g, " ")
    .trim();

/** Drops everything between an opening and closing tag of these kinds. An unclosed one drops the rest. */
function without(html: string, tags: string[]) {
  let out = html;
  for (const tag of tags) {
    const open = new RegExp(`<${tag}[\\s>]`, "i");
    const parts: string[] = [];
    let rest = out;
    for (let m = open.exec(rest); m; m = open.exec(rest)) {
      parts.push(rest.slice(0, m.index));
      const end = rest.slice(m.index).search(new RegExp(`</${tag}\\s*>`, "i"));
      rest = end < 0 ? "" : rest.slice(rest.indexOf(">", m.index + end) + 1);
    }
    out = parts.join(" ") + rest;
  }
  return out;
}

const attr = (tag: string, name: string) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "i").exec(tag)?.slice(1).find((x) => x !== undefined) ?? null;

/** Title and description first, then the visible words, one line per block. */
export function pageText(html: string, url: string): PageText {
  const head = [/<title[^>]*>([^<]{1,300})/i.exec(html)?.[1] ?? ""];
  for (const [tag] of html.matchAll(/<meta\b[^>]{1,2000}>/gi)) {
    if (/^(description|og:description)$/i.test(attr(tag, "name") ?? attr(tag, "property") ?? "")) head.push(attr(tag, "content") ?? "");
  }
  const body = without(html, ["head", "script", "style", "noscript", "svg", "template", "iframe"]);
  let aboutUrl: string | null = null;
  let clientsUrl: string | null = null;
  const site = URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, "") : "";
  for (const m of body.matchAll(/<a\b([^>]{1,2000})>([\s\S]{0,300}?)<\/a>/gi)) {
    const href = attr(m[1]!, "href");
    if (!href || !URL.canParse(href, url)) continue;
    const to = new URL(href, url);
    if (to.hostname.replace(/^www\./, "") !== site || !/^https?:$/.test(to.protocol)) continue;
    to.hash = "";
    if (/^\/([\w-]+\/)?(about|about-?us|who-we-are|our-story|company|overview|corporate-profile)(\.\w+)?\/?$/i.test(to.pathname)) aboutUrl ??= to.toString();
    else if (/^\/([\w-]+\/)?((our-)?(customers?|clients?|work)|customer-stories|case-stud(y|ies)|success-stories|portfolio)(\.\w+)?\/?$/i.test(to.pathname)) clientsUrl ??= to.toString();
    if (aboutUrl && clientsUrl) break;
  }
  const seen = new Set<string>();
  const lines = [...head, ...body.replace(/<!--[\s\S]*?-->/g, " ").replace(/<\/?(?:p|div|li|h[1-6]|section|article|header|footer|nav|br|tr|td|ul|ol|main|button)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").split("\n")]
    .map(plain)
    // Menus repeat for phones and desktops.
    .filter((l) => l.length > 2 && !seen.has(l) && seen.add(l));
  return { url, text: lines.join("\n"), aboutUrl, clientsUrl };
}

/** 600 KB holds the words of a home page; what comes after is scripts. */
const TEXT_BYTES = 600_000;
export const livePageText: PageReader = async (url) => {
  const page = await readHtml(url, TEXT_BYTES);
  return page && pageText(page.html, page.url);
};
export const fixturePageText: PageReader = async (url) =>
  isLinkedIn(url) || url.includes("/dead") ? null : { url, text: `Welcome to ${new URL(url).hostname}. We work across India with 400 staff in Pune, and have since we opened. Our teams answer within a day, on the phone or in person, and every customer has one person to call. Read what we do, who we work with and how to join us.`, aboutUrl: null };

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
export const getPageReader = (): PageReader => (sampleData() ? fixturePageText : livePageText);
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

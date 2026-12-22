import type {
  CalendarEvent,
  DraftRef,
  GoogleApi,
  MessageFull,
  MessageMeta,
  TokenSet,
} from "./types";
import { CONNECT_SCOPES, GoogleAccessEndedError } from "./types";

const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const SHEETS = "https://sheets.googleapis.com/v4/spreadsheets";
/** The id of the tab the app owns. Other tabs the user adds are left alone. */
const LEADS_TAB = 1;
const CELL_MAX = 50_000;
const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary";

export class GoogleApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

const API_NAMES: Record<string, string> = { gmail: "Gmail API", calendar: "Google Calendar API", sheets: "Google Sheets API", drive: "Google Drive API" };

/** A plain message from Google's error body, so a disabled API or a missing permission says so. */
export async function explainGoogleError(res: Pick<Response, "status" | "text">, path: string): Promise<string> {
  const base = `Google API ${path} failed with HTTP ${res.status}`;
  let reason = "";
  let detail = "";
  try {
    const body = JSON.parse(await res.text()) as {
      error?: { message?: string; errors?: { reason?: string }[]; details?: { reason?: string }[] };
    };
    reason = body.error?.details?.find((d) => d.reason)?.reason ?? body.error?.errors?.[0]?.reason ?? "";
    detail = (body.error?.message ?? "").slice(0, 200);
  } catch {
    return base;
  }
  const api = API_NAMES[path.split("/").filter(Boolean)[0] ?? ""] ?? "this Google API";
  if (reason === "SERVICE_DISABLED" || reason === "accessNotConfigured" || /has not been used|is disabled/i.test(detail)) {
    return `The ${api} is turned off in the Google Cloud project that owns this app's login. Turn it on in the Google Cloud console, wait a minute, and try again.`;
  }
  if (reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT" || reason === "insufficientPermissions") {
    return `Google did not give the app permission for the ${api}. Reconnect Google and tick every box on the permission screen.`;
  }
  if (res.status === 429 || /rateLimitExceeded|RATE_LIMIT_EXCEEDED/i.test(reason) || /Quota exceeded/i.test(detail)) {
    return `Google limits how fast the ${api} can be read for one person, and the app kept hitting that limit for a few minutes. Wait a couple of minutes and try again.`;
  }
  return detail ? `${base}: ${detail}` : base;
}

/** Waits between tries when Google says the app is calling too fast. Gmail's limits are per user per minute. */
export const RATE_LIMIT_WAITS_MS = [2_000, 5_000, 15_000, 30_000, 45_000];

/** True when Google refused a call only because of its rate limits, so waiting and trying again works. */
export async function isRateLimited(res: Pick<Response, "status" | "clone">) {
  if (res.status === 429) return true;
  if (res.status !== 403) return false;
  const text = await res.clone().text().catch(() => "");
  return /rateLimitExceeded|userRateLimitExceeded|RATE_LIMIT_EXCEEDED|Quota exceeded/i.test(text);
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function gfetch<T>(token: string, url: string, init: RequestInit = {}, waits = RATE_LIMIT_WAITS_MS): Promise<T> {
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, {
      ...init,
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...init.headers },
    });
    if (res.ok || attempt >= waits.length || !(await isRateLimited(res))) break;
    await sleep(waits[attempt]!);
  }
  if (!res.ok) {
    // Never include the token in errors.
    throw new GoogleApiError(await explainGoogleError(res, new URL(url).pathname), res.status);
  }
  return (await res.json()) as T;
}

function tokenSet(json: {
  access_token: string;
  refresh_token?: string;
  expires_in: number;
  scope: string;
}): TokenSet {
  return {
    accessToken: json.access_token,
    refreshToken: json.refresh_token,
    expiresAt: new Date(Date.now() + json.expires_in * 1000),
    scope: json.scope,
  };
}

async function tokenRequest(params: Record<string, string>) {
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      client_secret: process.env.AUTH_GOOGLE_SECRET ?? "",
      ...params,
    }),
  });
  if (!res.ok) {
    const { error } = (await res.json().catch(() => ({}))) as { error?: string };
    // The user removed access, changed their password, or (while the Google app is in Testing) 7 days passed.
    if (error === "invalid_grant" && params.grant_type === "refresh_token") throw new GoogleAccessEndedError();
    throw new GoogleApiError(`Google token request failed with HTTP ${res.status}`, res.status);
  }
  return tokenSet(await res.json());
}

type GmailHeader = { name: string; value: string };
type GmailPart = {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
  headers?: GmailHeader[];
};
type GmailMessage = {
  id: string;
  threadId: string;
  labelIds?: string[];
  snippet?: string;
  internalDate?: string;
  payload?: GmailPart;
};

const splitAddresses = (v: string) =>
  v
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

function toMeta(m: GmailMessage): MessageMeta {
  const h = (name: string) =>
    m.payload?.headers?.find((x) => x.name.toLowerCase() === name.toLowerCase())?.value ?? "";
  return {
    id: m.id,
    threadId: m.threadId,
    from: h("From"),
    to: splitAddresses(h("To")),
    cc: splitAddresses(h("Cc")),
    subject: h("Subject"),
    date: new Date(Number(m.internalDate ?? Date.now())).toISOString(),
    snippet: m.snippet ?? "",
    labelIds: m.labelIds ?? [],
    rfcMessageId: h("Message-ID") || undefined,
    autoReply:
      /auto-replied/i.test(h("Auto-Submitted")) || !!h("X-Autoreply") || !!h("X-Autorespond") || /auto_reply/i.test(h("Precedence")) || undefined,
  };
}

function plainBody(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/plain" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url").toString("utf8");
  }
  for (const p of part.parts ?? []) {
    const t = plainBody(p);
    if (t) return t;
  }
  return "";
}

/** Many out of office replies are HTML only. */
function htmlBody(part: GmailPart | undefined): string {
  if (!part) return "";
  if (part.mimeType === "text/html" && part.body?.data) {
    return Buffer.from(part.body.data, "base64url")
      .toString("utf8")
      .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
      .replace(/<br\s*\/?>|<\/(p|div|tr|li)>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&#39;|&rsquo;/g, "'")
      .replace(/&amp;/g, "&");
  }
  for (const p of part.parts ?? []) {
    const t = htmlBody(p);
    if (t) return t;
  }
  return "";
}

const META = "format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Cc&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=Message-ID&metadataHeaders=Auto-Submitted&metadataHeaders=X-Autoreply&metadataHeaders=X-Autorespond&metadataHeaders=Precedence";

function encodeHeader(v: string) {
  return /^[\x20-\x7e]*$/.test(v) ? v : `=?UTF-8?B?${Buffer.from(v, "utf8").toString("base64")}?=`;
}

export const liveGoogle: GoogleApi = {
  authUrl({ state, redirectUri, loginHint, extraScopes = [] }) {
    const p = new URLSearchParams({
      client_id: process.env.AUTH_GOOGLE_ID ?? "",
      redirect_uri: redirectUri,
      response_type: "code",
      scope: [...CONNECT_SCOPES, ...extraScopes].join(" "),
      access_type: "offline",
      prompt: "consent",
      include_granted_scopes: "true",
      state,
    });
    if (loginHint) p.set("login_hint", loginHint);
    return `https://accounts.google.com/o/oauth2/v2/auth?${p}`;
  },

  exchangeCode(code, redirectUri) {
    return tokenRequest({ code, redirect_uri: redirectUri, grant_type: "authorization_code" });
  },

  refreshAccessToken(refreshToken) {
    return tokenRequest({ refresh_token: refreshToken, grant_type: "refresh_token" });
  },

  async createSheet(accessToken, title) {
    const res = await gfetch<{ spreadsheetId: string }>(accessToken, `${SHEETS}?fields=spreadsheetId`, {
      method: "POST",
      body: JSON.stringify({ properties: { title }, sheets: [{ properties: { sheetId: LEADS_TAB, title: "Leads" } }] }),
    });
    return res.spreadsheetId;
  },

  async writeSheet(accessToken, sheetId, rows) {
    const url = `${SHEETS}/${encodeURIComponent(sheetId)}`;
    let tabs: number[];
    try {
      const res = await gfetch<{ sheets?: { properties: { sheetId: number } }[] }>(accessToken, `${url}?fields=sheets.properties.sheetId`);
      tabs = (res.sheets ?? []).map((x) => x.properties.sheetId);
    } catch (e) {
      if (e instanceof GoogleApiError && (e.status === 404 || e.status === 403)) return false;
      throw e;
    }
    const gridProperties = { rowCount: Math.max(rows.length, 2), columnCount: rows[0]!.length, frozenRowCount: 1 };
    // One request, applied as a whole: a failure leaves the previous export in place.
    await gfetch(accessToken, `${url}:batchUpdate`, {
      method: "POST",
      body: JSON.stringify({
        requests: [
          ...(tabs.includes(LEADS_TAB) ? [] : [{ addSheet: { properties: { sheetId: LEADS_TAB, title: `Leads ${new Date().toISOString().slice(0, 16)}` } } }]),
          { updateSheetProperties: { properties: { sheetId: LEADS_TAB, gridProperties }, fields: "gridProperties(rowCount,columnCount,frozenRowCount)" } },
          { updateCells: { range: { sheetId: LEADS_TAB }, fields: "userEnteredValue" } },
          {
            updateCells: {
              start: { sheetId: LEADS_TAB, rowIndex: 0, columnIndex: 0 },
              // Stored as text, so a value starting with "=" is never run as a formula.
              rows: rows.map((r) => ({ values: r.map((v) => (v ? { userEnteredValue: { stringValue: v.slice(0, CELL_MAX) } } : {})) })),
              fields: "userEnteredValue",
            },
          },
        ],
      }),
    });
    return true;
  },

  async getProfileName(accessToken) {
    const info = await gfetch<{ name?: string }>(accessToken, "https://openidconnect.googleapis.com/v1/userinfo");
    return { name: info.name?.trim() || null, signature: null };
  },

  async getUserEmail(accessToken) {
    const info = await gfetch<{ email: string }>(accessToken, "https://openidconnect.googleapis.com/v1/userinfo");
    return info.email;
  },

  async revokeToken(token) {
    const res = await fetch("https://oauth2.googleapis.com/revoke", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token }),
    });
    // 400 means the token is already invalid or revoked, which is the outcome we want.
    if (!res.ok && res.status !== 400) {
      throw new GoogleApiError(`Google token revoke failed with HTTP ${res.status}`, res.status);
    }
  },

  async searchMessages(accessToken, query, max = 100) {
    const ids: { id: string }[] = [];
    let pageToken: string | undefined;
    do {
      const p = new URLSearchParams({ q: query, maxResults: String(Math.min(100, max - ids.length)) });
      if (pageToken) p.set("pageToken", pageToken);
      const page = await gfetch<{ messages?: { id: string }[]; nextPageToken?: string }>(
        accessToken,
        `${GMAIL}/messages?${p}`,
      );
      ids.push(...(page.messages ?? []));
      pageToken = page.nextPageToken;
    } while (pageToken && ids.length < max);
    const out: MessageMeta[] = [];
    // Small batches with a pause keep within Gmail's per-user rate limits; gfetch waits and retries if they are hit anyway.
    for (let i = 0; i < ids.length; i += 5) {
      if (i > 0) await sleep(200);
      const batch = await Promise.all(
        ids.slice(i, i + 5).map((m) => gfetch<GmailMessage>(accessToken, `${GMAIL}/messages/${m.id}?${META}`)),
      );
      out.push(...batch.map(toMeta));
    }
    return out;
  },

  async getMessage(accessToken, id): Promise<MessageFull> {
    const m = await gfetch<GmailMessage>(accessToken, `${GMAIL}/messages/${id}?format=full`);
    return { ...toMeta(m), body: plainBody(m.payload) || htmlBody(m.payload) };
  },

  async getThread(accessToken, threadId) {
    const t = await gfetch<{ messages?: GmailMessage[] }>(accessToken, `${GMAIL}/threads/${threadId}?${META}`);
    return (t.messages ?? []).map(toMeta);
  },

  async listEvents(accessToken, { timeMin, timeMax }) {
    const out: CalendarEvent[] = [];
    let pageToken: string | undefined;
    do {
      const p = new URLSearchParams({
        timeMin: timeMin.toISOString(),
        timeMax: timeMax.toISOString(),
        singleEvents: "true",
        maxResults: "250",
      });
      if (pageToken) p.set("pageToken", pageToken);
      const page = await gfetch<{
        items?: {
          id: string;
          summary?: string;
          htmlLink?: string;
          start?: { dateTime?: string; date?: string };
          attendees?: { email: string }[];
          organizer?: { email?: string };
        }[];
        nextPageToken?: string;
      }>(accessToken, `${CAL}/events?${p}`);
      for (const e of page.items ?? []) {
        out.push({
          id: e.id,
          summary: e.summary ?? "",
          htmlLink: e.htmlLink,
          start: new Date(e.start?.dateTime ?? e.start?.date ?? 0).toISOString(),
          attendees: (e.attendees ?? []).map((a) => a.email),
          organizer: e.organizer?.email,
        });
      }
      pageToken = page.nextPageToken;
    } while (pageToken && out.length < 2500);
    return out;
  },

  async createDraft(accessToken, d) {
    const headers = [
      `To: ${d.to}`,
      `Subject: ${encodeHeader(d.subject)}`,
      "Content-Type: text/plain; charset=UTF-8",
      "MIME-Version: 1.0",
    ];
    if (d.inReplyTo) headers.push(`In-Reply-To: ${d.inReplyTo}`, `References: ${d.inReplyTo}`);
    const raw = Buffer.from(`${headers.join("\r\n")}\r\n\r\n${d.body}`, "utf8").toString("base64url");
    const res = await gfetch<{ id: string; message: { id: string; threadId: string } }>(
      accessToken,
      `${GMAIL}/drafts`,
      { method: "POST", body: JSON.stringify({ message: { raw, threadId: d.threadId } }) },
    );
    return { draftId: res.id, messageId: res.message.id, threadId: res.message.threadId };
  },

  async getDraft(accessToken, draftId): Promise<DraftRef | null> {
    try {
      const res = await gfetch<{ id: string; message: { id: string; threadId: string } }>(
        accessToken,
        `${GMAIL}/drafts/${draftId}?format=minimal`,
      );
      return { draftId: res.id, messageId: res.message.id, threadId: res.message.threadId };
    } catch (e) {
      if (e instanceof GoogleApiError && e.status === 404) return null;
      throw e;
    }
  },
};

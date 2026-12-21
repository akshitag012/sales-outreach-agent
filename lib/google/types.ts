export type TokenSet = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: Date;
  scope: string;
};

/** Gmail message headers and snippet. No body. */
export type MessageMeta = {
  id: string;
  threadId: string;
  from: string;
  to: string[];
  cc: string[];
  subject: string;
  /** ISO timestamp */
  date: string;
  snippet: string;
  labelIds: string[];
  /** RFC 822 Message-ID header, used to thread follow ups. */
  rfcMessageId?: string;
  /** The headers say a machine wrote this reply (Auto-Submitted, X-Autoreply and similar). */
  autoReply?: boolean;
};

export type MessageFull = MessageMeta & { body: string };

export type CalendarEvent = {
  id: string;
  summary: string;
  /** ISO timestamp */
  start: string;
  htmlLink?: string;
  attendees: string[];
  organizer?: string;
};

export type DraftRef = { draftId: string; messageId: string; threadId: string };

export type DraftInput = {
  to: string;
  subject: string;
  body: string;
  /** Put the draft in an existing thread (follow ups). */
  threadId?: string;
  inReplyTo?: string;
};

/** Gmail and Calendar scopes requested on the connect screen (A2). */
export const CONNECT_SCOPES = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/calendar.readonly",
];

/**
 * E2: asked for only when the user exports to a Google Sheet. It covers files this app created and nothing else in
 * the user's Drive.
 */
export const SHEET_SCOPE = "https://www.googleapis.com/auth/drive.file";

/** Google no longer accepts the stored refresh token, so only the user can restore access. */
export class GoogleAccessEndedError extends Error {
  constructor() {
    super("Google access has ended. Connect Gmail and Calendar again.");
  }
}

export interface GoogleApi {
  authUrl(o: { state: string; redirectUri: string; loginHint?: string; extraScopes?: string[] }): string;
  exchangeCode(code: string, redirectUri: string): Promise<TokenSet>;
  refreshAccessToken(refreshToken: string): Promise<TokenSet>;
  getUserEmail(accessToken: string): Promise<string>;
  /** The profile name Google has for the user, if the granted scopes include it, and a suggested signature. */
  getProfileName(accessToken: string): Promise<{ name: string | null; signature: string | null }>;
  /** Revokes an OAuth token (A3). */
  revokeToken(token: string): Promise<void>;
  /** Gmail search, returning headers and snippets only. */
  searchMessages(accessToken: string, query: string, max?: number): Promise<MessageMeta[]>;
  /** One message with its text. Used only for voice examples the user keeps, and to read the return date in an out of office reply (not stored). */
  getMessage(accessToken: string, id: string): Promise<MessageFull>;
  getThread(accessToken: string, threadId: string): Promise<MessageMeta[]>;
  listEvents(accessToken: string, range: { timeMin: Date; timeMax: Date }): Promise<CalendarEvent[]>;
  /** D5: creates a Gmail draft. There is deliberately no method that sends mail. */
  createDraft(accessToken: string, draft: DraftInput): Promise<DraftRef>;
  /** Returns null when the draft no longer exists (it was sent or deleted). */
  getDraft(accessToken: string, draftId: string): Promise<DraftRef | null>;
  /** E2: creates an empty spreadsheet in the user's Drive and returns its id. */
  createSheet(accessToken: string, title: string): Promise<string>;
  /** Replaces the app's "Leads" tab. Returns false when the spreadsheet is gone or no longer open to the app. */
  writeSheet(accessToken: string, sheetId: string, rows: string[][]): Promise<boolean>;
}

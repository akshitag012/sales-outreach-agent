/**
 * Fixture Google client. Replaces live calls in tests and in USE_FIXTURES=1 runs.
 * Tokens carry the user's email so each user gets their own mailbox (see mailbox.ts).
 */
import { buildMailbox, matchesQuery, scenarioFor, type Mailbox } from "./mailbox";
import { SAMPLE_BUSINESSES } from "./sample-businesses";
import { SHEET_SCOPE, type GoogleApi, type MessageFull } from "./types";

const store = globalThis as unknown as { __fixtureMailboxes?: Map<string, Mailbox> };
const boxes = () => (store.__fixtureMailboxes ??= new Map());

export function fixtureMailbox(email: string): Mailbox {
  const key = email.toLowerCase();
  let box = boxes().get(key);
  if (!box) {
    box = buildMailbox(key);
    boxes().set(key, box);
  }
  return box;
}

const sheetStore = globalThis as unknown as { __fixtureSheets?: Map<string, { owner: string; rows: string[][] }> };
export const sheets = () => (sheetStore.__fixtureSheets ??= new Map());

export function resetFixtureMailboxes() {
  boxes().clear();
}

function emailFromToken(token: string) {
  const i = token.indexOf(":");
  if (i < 0) throw new Error("Not a fixture token");
  return token.slice(i + 1);
}

/** Simulates the user pressing Send on a Gmail draft. */
export function simulateSend(email: string, draftId: string, at = new Date()) {
  const box = fixtureMailbox(email);
  const d = box.drafts.get(draftId);
  if (!d) throw new Error(`No draft ${draftId}`);
  box.drafts.delete(draftId);
  box.messages.push({ ...d.message, labelIds: ["SENT"], date: at.toISOString() });
  return d;
}

/** Simulates the lead replying in a thread. */
export function simulateReply(email: string, threadId: string, at = new Date()) {
  const box = fixtureMailbox(email);
  const first = box.messages.find((m) => m.threadId === threadId);
  if (!first) throw new Error(`No thread ${threadId}`);
  const reply: MessageFull = {
    id: `reply-${threadId}-${box.messages.length}`,
    threadId,
    from: first.to[0] ?? "lead@example.com",
    to: [box.userEmail],
    cc: [],
    subject: `Re: ${first.subject}`,
    snippet: "Thanks, let's talk.",
    body: "Thanks, let's talk.",
    date: at.toISOString(),
    labelIds: ["INBOX"],
  };
  box.messages.push(reply);
  return reply;
}

/** Simulates an out of office reply. Exchange often starts a new thread with its own subject. */
export function simulateAutoReply(email: string, threadId: string, body: string, at = new Date(), o: { newThread?: boolean } = {}) {
  const box = fixtureMailbox(email);
  const reply = simulateReply(email, threadId, at);
  const mine = box.messages.find((m) => m.id === reply.id)!;
  Object.assign(mine, {
    subject: `Automatic reply: ${reply.subject.replace(/^(Re: )+/, "")}`,
    body,
    snippet: body.slice(0, 40),
    autoReply: true,
    ...(o.newThread ? { threadId: `auto-${reply.id}` } : {}),
  });
  return mine;
}

function withoutBody(m: MessageFull) {
  const meta: Partial<MessageFull> = { ...m };
  delete meta.body;
  return meta as Omit<MessageFull, "body">;
}

export type FixtureGoogle = GoogleApi & { revoked: string[] };

export function fixtureGoogle(): FixtureGoogle {
  const revoked: string[] = [];
  let draftSeq = 0;
  return {
    revoked,
    authUrl({ state, redirectUri, loginHint, extraScopes }) {
      const p = new URLSearchParams({ code: `fixture-code${extraScopes?.length ? "+sheet" : ""}:${loginHint ?? "user@example.com"}`, state });
      return `${redirectUri}?${p}`;
    },
    async exchangeCode(code) {
      const email = emailFromToken(code);
      return {
        accessToken: `fixture-access:${email}`,
        refreshToken: `fixture-refresh:${email}`,
        expiresAt: new Date(Date.now() + 3600_000),
        scope: `openid email gmail.readonly gmail.compose calendar.readonly${code.startsWith("fixture-code+sheet:") ? ` ${SHEET_SCOPE}` : ""}`,
      };
    },
    async createSheet(accessToken) {
      const id = `fixture-sheet-${sheets().size + 1}`;
      sheets().set(id, { owner: emailFromToken(accessToken), rows: [] });
      return id;
    },
    async writeSheet(accessToken, sheetId, rows) {
      const sheet = sheets().get(sheetId);
      if (!sheet || sheet.owner !== emailFromToken(accessToken)) return false;
      sheet.rows = rows;
      return true;
    },
    async refreshAccessToken(refreshToken) {
      const email = emailFromToken(refreshToken);
      return {
        accessToken: `fixture-access:${email}`,
        expiresAt: new Date(Date.now() + 3600_000),
        scope: "openid email gmail.readonly gmail.compose calendar.readonly",
      };
    },
    async getUserEmail(accessToken) {
      return emailFromToken(accessToken);
    },
    async getProfileName(accessToken) {
      const scenario = scenarioFor(emailFromToken(accessToken));
      const b = scenario === "portea" || scenario === "coaching" ? SAMPLE_BUSINESSES[scenario] : null;
      return b ? { name: b.sender.name, signature: b.sender.signature } : { name: null, signature: null };
    },
    async revokeToken(token) {
      revoked.push(token);
    },
    async searchMessages(accessToken, query, max = 100) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      return box.messages
        .filter((m) => matchesQuery(m, query, box.userEmail))
        .sort((a, b) => b.date.localeCompare(a.date))
        .slice(0, max)
        .map(withoutBody);
    },
    async getMessage(accessToken, id) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      const m = box.messages.find((x) => x.id === id);
      if (!m) throw new Error(`No message ${id}`);
      return m;
    },
    async getThread(accessToken, threadId) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      return box.messages
        .filter((m) => m.threadId === threadId)
        .sort((a, b) => a.date.localeCompare(b.date))
        .map(withoutBody);
    },
    async listEvents(accessToken, { timeMin, timeMax }) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      return box.events.filter((e) => {
        const t = Date.parse(e.start);
        return t >= timeMin.getTime() && t <= timeMax.getTime();
      });
    },
    async createDraft(accessToken, d) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      draftSeq += 1;
      const draftId = `draft-${Date.now().toString(36)}-${draftSeq}`;
      const messageId = `dm-${draftId}`;
      const threadId = d.threadId ?? `dt-${draftId}`;
      box.drafts.set(draftId, {
        messageId,
        threadId,
        message: {
          id: messageId,
          threadId,
          from: box.userEmail,
          to: [d.to],
          cc: [],
          subject: d.subject,
          snippet: d.body.slice(0, 100),
          body: d.body,
          date: new Date().toISOString(),
          labelIds: ["DRAFT"],
          rfcMessageId: `<${messageId}@mail.example>`,
        },
      });
      return { draftId, messageId, threadId };
    },
    async getDraft(accessToken, draftId) {
      const box = fixtureMailbox(emailFromToken(accessToken));
      const d = box.drafts.get(draftId);
      return d ? { draftId, messageId: d.messageId, threadId: d.threadId } : null;
    },
  };
}

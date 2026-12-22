/**
 * The only code in the app that sends an email: the daily digest (T5), from the user's own Gmail
 * to that same user, and only if they opted in.
 *
 * Safety by construction:
 * - No function here takes a recipient. The address is read from the user's connected Google account.
 * - Before sending, the live Gmail account's address must match the stored connection, and the built
 *   message must be addressed to exactly that one address (no Cc, no Bcc, no other To).
 * - Uses the gmail.compose scope the app already has. No new scope and no mail service.
 * The no-send guard test allows this file and no other.
 */
import { eq } from "drizzle-orm";
import type { Db } from "@/db";
import { googleConnections, users } from "@/db/schema";
import { track } from "@/lib/analytics";
import type { Digest } from "@/lib/services/tracking";
import { getAccessToken } from "./tokens";
import type { GoogleApi } from "./types";

export type SelfDigestResult = { sent: boolean; skipped?: string; messageId?: string };

/** Sends a raw RFC 822 message from the signed in Gmail account. Replaced by a fixture in tests and demos. */
type RawSender = (accessToken: string, raw: string) => Promise<{ id: string }>;

const liveSender: RawSender = async (accessToken, raw) => {
  const res = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(raw, "utf8").toString("base64url") }),
  });
  if (!res.ok) throw new Error(`Gmail ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { id: string };
};

/** Fixture: the digest lands in the sample mailbox as a message the user sent to themselves. */
const fixtureSender: RawSender = async (accessToken, raw) => {
  const { fixtureMailbox } = await import("./fixture");
  const self = accessToken.slice(accessToken.indexOf(":") + 1);
  const box = fixtureMailbox(self);
  const head = raw.slice(0, raw.indexOf("\r\n\r\n"));
  const id = `self-digest-${box.messages.length}`;
  box.messages.push({
    id,
    threadId: id,
    from: self,
    to: recipients(raw),
    cc: [],
    subject: /^Subject: (.*)$/m.exec(head)?.[1] ?? "",
    date: new Date().toISOString(),
    snippet: raw.slice(raw.indexOf("\r\n\r\n") + 4, raw.indexOf("\r\n\r\n") + 104),
    labelIds: ["SENT", "INBOX"],
    body: raw.slice(raw.indexOf("\r\n\r\n") + 4),
  });
  return { id };
};

const g = globalThis as unknown as { __rawSender?: RawSender };
export function setRawSender(s: RawSender | undefined) {
  g.__rawSender = s;
}
function sender(): RawSender {
  return g.__rawSender ?? (process.env.USE_FIXTURES === "1" ? fixtureSender : liveSender);
}

/** Every address in the To, Cc and Bcc headers of a raw message. */
export function recipients(raw: string): string[] {
  const head = raw.slice(0, raw.indexOf("\r\n\r\n")).replace(/\r\n[ \t]+/g, " ");
  const out: string[] = [];
  for (const line of head.split("\r\n")) {
    const m = /^(to|cc|bcc):(.*)$/i.exec(line);
    if (m) out.push(...(m[2]!.match(/[^\s<>,;"]+@[^\s<>,;"]+/g) ?? []).map((a) => a.toLowerCase()));
  }
  return out;
}

/** Throws unless the message goes to exactly one address, the user's own. */
export function assertSelfAddressed(raw: string, self: string) {
  const to = recipients(raw);
  if (to.length !== 1 || to[0] !== self.toLowerCase()) {
    throw new Error("Refusing to send: the digest may only go to your own address");
  }
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const esc = (t: string) => t.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
/** Company names come from research, so keep them to one plain line. */
const oneLine = (t: string) => t.replace(/[\r\n]+/g, " ").slice(0, 200);

export function digestHasNews(d: Digest) {
  return d.awaitingApproval.length + d.followUpsDue.length + d.replies.length > 0;
}

/** The same three lists as the Today card on the home page. */
export function renderDigest(d: Digest, appUrl: string) {
  const subject = `Outreach today: ${plural(d.awaitingApproval.length, "draft")} to approve, ${plural(d.followUpsDue.length, "follow up")} due, ${plural(d.replies.length, "reply", "replies")}`;
  const sections: [string, string[]][] = [
    [
      "Drafts awaiting approval",
      d.awaitingApproval.map(
        (a) => `${oneLine(a.company)}: ${a.stepNumber === 0 ? "first outreach" : `follow up ${a.stepNumber}`} (${a.channel === "email" ? "email" : "LinkedIn"})`,
      ),
    ],
    ["Follow ups due today", d.followUpsDue.map((f) => `${oneLine(f.company)}: follow up ${f.stepNumber}`)],
    ["Replies since yesterday", d.replies.map((r) => oneLine(r.company))],
    ...(d.outOfOffice.length
      ? [["Out of office, follow ups paused", d.outOfOffice.map((l) => `${oneLine(l.company)}: until ${l.until}`)] as [string, string[]]]
      : []),
  ];
  const text = [
    "Good morning. Here is your outreach for today.",
    ...sections.map(([h, items]) => `${h} (${items.length})\n${items.map((i) => `- ${i}`).join("\n") || "- None"}`),
    `Review drafts: ${appUrl}/drafts`,
    "Nothing goes to a lead without you: approved emails wait in your Gmail drafts.",
    `You get this because you turned on "Email me my daily digest". Turn it off in Settings: ${appUrl}/settings`,
  ].join("\n\n");
  const html = `<p>Good morning. Here is your outreach for today.</p>${sections
    .map(([h, items]) => `<h3>${esc(h)} (${items.length})</h3><ul>${items.map((i) => `<li>${esc(i)}</li>`).join("") || "<li>None</li>"}</ul>`)
    .join("")}<p><a href="${esc(appUrl)}/drafts">Review drafts</a></p><p>Nothing goes to a lead without you: approved emails wait in your Gmail drafts.</p><p style="color:#71717a">You get this because you turned on "Email me my daily digest". <a href="${esc(appUrl)}/settings">Turn it off in Settings</a>.</p>`;
  return { subject, text, html };
}

function buildRaw(self: string, mail: { subject: string; text: string; html: string }) {
  const boundary = `digest-${Date.now().toString(36)}`;
  const headers = [
    `From: ${self}`,
    `To: ${self}`,
    `Subject: ${mail.subject}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
  ];
  const part = (type: string, body: string) =>
    `--${boundary}\r\nContent-Type: ${type}; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(body, "utf8").toString("base64")}`;
  return `${headers.join("\r\n")}\r\n\r\n${part("text/plain", mail.text)}\r\n${part("text/html", mail.html)}\r\n--${boundary}--`;
}

/**
 * Emails the digest to the user's own Gmail address, if they opted in and there is something to report.
 * There is deliberately no recipient parameter.
 */
export async function sendSelfDigest(db: Db, userId: string, deps: { google: GoogleApi; digest: Digest }): Promise<SelfDigestResult> {
  const user = await db.query.users.findFirst({ where: eq(users.id, userId) });
  if (!user?.digestEmailEnabled) return { sent: false, skipped: "not opted in" };
  if (!digestHasNews(deps.digest)) return { sent: false, skipped: "nothing to report" };
  const conn = await db.query.googleConnections.findFirst({ where: eq(googleConnections.userId, userId) });
  if (!conn?.googleEmail) return { sent: false, skipped: "Gmail not connected" };

  const token = await getAccessToken(db, userId, deps.google);
  // The account the token belongs to must be the one the user connected.
  const self = (await deps.google.getUserEmail(token)).toLowerCase();
  if (self !== conn.googleEmail.toLowerCase()) {
    await track(db, userId, "digest_email_refused", { reason: "account mismatch" });
    return { sent: false, skipped: "the Gmail account no longer matches the connected one" };
  }

  const raw = buildRaw(self, renderDigest(deps.digest, process.env.AUTH_URL ?? "http://localhost:3000"));
  assertSelfAddressed(raw, self);
  const res = await sender()(token, raw);
  await track(db, userId, "digest_emailed", {
    awaiting: deps.digest.awaitingApproval.length,
    followUps: deps.digest.followUpsDue.length,
    replies: deps.digest.replies.length,
  });
  return { sent: true, messageId: res.id };
}

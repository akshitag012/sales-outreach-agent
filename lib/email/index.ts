/**
 * Mail to the user themselves: only the daily digest (T5), sent through Resend.
 * Outreach is never sent by the app; it only becomes Gmail drafts the user sends.
 */
export type DigestMail = { to: string; subject: string; text: string; html: string };
export interface Mailer {
  deliverDigest(mail: DigestMail): Promise<{ id: string | null; skipped?: string }>;
}

const g = globalThis as unknown as { __mailer?: Mailer; __outbox?: DigestMail[] };

/** Fixture outbox for tests and USE_FIXTURES=1. */
export const fixtureOutbox = () => (g.__outbox ??= []);
export const fixtureMailer: Mailer = {
  async deliverDigest(mail) {
    fixtureOutbox().push(mail);
    return { id: `fixture-${fixtureOutbox().length}` };
  },
};

export const resendMailer: Mailer = {
  async deliverDigest(mail) {
    const key = process.env.RESEND_API_KEY;
    const from = process.env.DIGEST_FROM_EMAIL;
    if (!key || !from) return { id: null, skipped: "RESEND_API_KEY or DIGEST_FROM_EMAIL is not set" };
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    const data = (await res.json()) as { id?: string };
    return { id: data.id ?? null };
  },
};

export function setMailer(m: Mailer | undefined) {
  g.__mailer = m;
}

export function getMailer(): Mailer {
  if (g.__mailer) return g.__mailer;
  return process.env.USE_FIXTURES === "1" ? fixtureMailer : resendMailer;
}

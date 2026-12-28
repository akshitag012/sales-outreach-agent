import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { leads, messages, users } from "@/db/schema";
import { freshDraft } from "@/lib/closing-line";
import { limitProblems } from "@/lib/limits";
import { voiceProblems } from "@/lib/voice-lint";

/** The reason of a draft that was only flagged for its closing line. The other checks never ran on it. */
const READ_ONCE = "The closing line was changed. Read it once before you approve it.";
/** Reasons that a new closing line can settle or cause. They are worked out again for the new text. */
const ABOUT_THE_LINE = /^(?:Replace the stock line|Ask one question only|The LinkedIn message is \d|The email body is \d)/;

/**
 * Drafts that wait for review keep the text they were written with, so a new closing line would only reach new drafts.
 * This puts it in the waiting ones too. Approved and sent messages are the user's own by then and stay as they are.
 * Runs on every production deploy, for every account, and changes nothing the second time.
 */
export async function refreshClosingLines(db: Db): Promise<number> {
  const waiting = await db
    .select({
      id: messages.id,
      userId: messages.userId,
      channel: messages.channel,
      step: messages.stepNumber,
      subject: messages.subject,
      text: messages.generatedText,
      status: messages.status,
      quality: messages.quality,
      name: users.name,
      signature: users.signature,
      company: leads.company,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.userId))
    .innerJoin(leads, and(eq(leads.id, messages.leadId), eq(leads.userId, messages.userId)))
    .where(inArray(messages.status, ["drafted", "flagged"]));
  let changed = 0;
  for (const m of waiting) {
    const o = { channel: m.channel, first: m.step === 0, sender: { name: m.name, signature: m.signature }, company: m.company };
    const tooLong = (text: string) => limitProblems(m.channel, { subject: m.subject, body: text }).some((p) => ABOUT_THE_LINE.test(p));
    let text = freshDraft(m.text, o);
    if (tooLong(text)) text = freshDraft(m.text, o, true);
    // A draft that could be approved before can still be approved: one without room for the line keeps the old one.
    if (text === m.text || (tooLong(text) && !tooLong(m.text))) continue;
    const reasons = (m.quality?.reasons ?? []).filter((r) => !ABOUT_THE_LINE.test(r));
    if (m.status === "flagged") {
      const now = [...voiceProblems(m.subject, text), ...limitProblems(m.channel, { subject: m.subject, body: text })];
      reasons.push(...now.filter((r) => ABOUT_THE_LINE.test(r)));
      if (!reasons.length) reasons.push(READ_ONCE);
    }
    const done = await db
      .update(messages)
      .set({ generatedText: text, ...(m.status === "flagged" ? { quality: { attempts: m.quality?.attempts ?? 1, pass: false, reasons } } : {}) })
      // Not one that was approved or rewritten in the meantime.
      .where(and(eq(messages.userId, m.userId), eq(messages.id, m.id), eq(messages.status, m.status), eq(messages.generatedText, m.text)))
      .returning({ id: messages.id });
    changed += done.length;
  }
  return changed;
}

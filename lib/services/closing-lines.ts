import { and, eq, inArray } from "drizzle-orm";
import type { Db } from "@/db";
import { messages } from "@/db/schema";
import { freshAsk, wholeAsk } from "@/lib/closing-line";
import { LINKEDIN_MAX_CHARS } from "@/lib/limits";

/** The reason of a draft that was only flagged for its closing line. The other checks never ran on it. */
const READ_ONCE = "The closing line was changed. Read it once before you approve it.";

/**
 * Drafts that wait for review keep the text they were written with, so a new closing line would only reach new drafts.
 * This puts it in the waiting ones too. Approved and sent messages are the user's own by then and stay as they are.
 * Runs on every production deploy, for every account, and changes nothing the second time.
 */
export async function refreshClosingLines(db: Db): Promise<number> {
  const waiting = await db
    .select({ id: messages.id, userId: messages.userId, channel: messages.channel, step: messages.stepNumber, text: messages.generatedText, status: messages.status, quality: messages.quality })
    .from(messages)
    .where(inArray(messages.status, ["drafted", "flagged"]));
  let changed = 0;
  for (const m of waiting) {
    const fresh = freshAsk(m.text, m.channel, m.step === 0);
    if (fresh === m.text) continue;
    const text = m.channel === "linkedin" ? wholeAsk(fresh) : fresh;
    const reasons = (m.quality?.reasons ?? []).filter((r) => !r.startsWith("Replace the stock line"));
    const tooLong = m.channel === "linkedin" && text.length >= LINKEDIN_MAX_CHARS;
    if (tooLong) reasons.push(`The LinkedIn message is ${text.length} characters; it must be under ${LINKEDIN_MAX_CHARS}.`);
    if (m.status === "flagged" && !reasons.length) reasons.push(READ_ONCE);
    const flagged = reasons.length > 0;
    const done = await db
      .update(messages)
      .set({ generatedText: text, status: flagged ? "flagged" : "drafted", quality: m.quality || flagged ? { attempts: m.quality?.attempts ?? 1, pass: !flagged, reasons } : null })
      // Not one that was approved or rewritten in the meantime.
      .where(and(eq(messages.userId, m.userId), eq(messages.id, m.id), eq(messages.status, m.status), eq(messages.generatedText, m.text)))
      .returning({ id: messages.id });
    changed += done.length;
  }
  return changed;
}

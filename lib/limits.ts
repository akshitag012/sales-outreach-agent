import { wordCount } from "@/lib/text";

/** D1 message limits, shared by the prompt, the server checks and the editor. */
export const EMAIL_MAX_WORDS = 120;
export const LINKEDIN_MAX_CHARS = 300;
/** For the page a client opens with a password. */
export const MIN_PASSWORD = 8;
/** Searches for a published email address, in each workspace. */
export const LOOKUPS_PER_DAY = 10;
export const LOOKUPS_USED = `You can search for ${LOOKUPS_PER_DAY} emails a day. Try again tomorrow, or add the address yourself.`;

/** D1 limits checked in code, before the model's quality check. */
export function limitProblems(channel: "email" | "linkedin", w: { subject: string | null; body: string }): string[] {
  const out: string[] = [];
  if (channel === "email") {
    if (!w.subject?.trim()) out.push("The email needs a subject.");
    const n = wordCount(w.body);
    if (n >= EMAIL_MAX_WORDS) out.push(`The email body is ${n} words; it must be under ${EMAIL_MAX_WORDS}.`);
  } else {
    const n = w.body.length;
    if (n >= LINKEDIN_MAX_CHARS) out.push(`The LinkedIn message is ${n} characters; it must be under ${LINKEDIN_MAX_CHARS}.`);
  }
  return out;
}

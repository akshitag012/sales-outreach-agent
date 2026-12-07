/**
 * M5 live acceptance run. Calls Anthropic and Gmail (creates one Gmail draft; never sends).
 *
 *   pnpm tsx --env-file=.env.local scripts/acceptance-m5.ts you@company.com
 *
 * Run it after scripts/acceptance-m4.ts, so the user has leads. Checks: 10 drafts meet the D1
 * limits, approving one creates a Gmail draft addressed to the lead, and a feedback note
 * changes the next draft. The no-send check is the Vitest guardrail test (tests/unit/guardrails.test.ts).
 */
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { liveGoogle } from "@/lib/google/live";
import { getAccessToken } from "@/lib/google/tokens";
import { EMAIL_MAX_WORDS, LINKEDIN_MAX_CHARS } from "@/lib/limits";
import { liveCheckUrl } from "@/lib/links";
import { addFeedback, approveMessage, draftLead, draftLeads, requestDrafts } from "@/lib/services/drafts";
import { wordCount } from "@/lib/text";

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: tsx scripts/acceptance-m5.ts <user email>");
  const db = await getDb();
  const user = await db.query.users.findFirst({ where: eq(s.users.email, email.toLowerCase()) });
  if (!user) throw new Error(`No user ${email}`);
  const deps = { google: liveGoogle, checkUrl: liveCheckUrl };
  const results: [string, boolean, string][] = [];

  const candidates = await db
    .select()
    .from(s.leads)
    .where(and(eq(s.leads.userId, user.id), inArray(s.leads.outreachStatus, ["not_contacted", "drafted"])))
    .orderBy(desc(s.leads.createdAt));
  const picked = candidates.filter((l) => l.email || l.linkedinUrl).slice(0, 10);
  const ids = await requestDrafts(db, user.id, picked.map((l) => l.id));
  await draftLeads(db, user.id, ids, deps);
  const drafts = await db
    .select()
    .from(s.messages)
    .where(and(eq(s.messages.userId, user.id), inArray(s.messages.leadId, ids), inArray(s.messages.status, ["drafted", "flagged"])));
  const bad = drafts.filter((m) =>
    m.channel === "email" ? !m.subject || wordCount(m.generatedText) >= EMAIL_MAX_WORDS : m.generatedText.length >= LINKEDIN_MAX_CHARS,
  );
  results.push(["10 drafts", drafts.length === 10, `${drafts.length} drafts, ${drafts.filter((d) => d.status === "flagged").length} flagged`]);
  results.push(["every draft within the D1 limits", bad.length === 0, bad.map((b) => b.id).join(", ") || "all within"]);

  const firstEmail = drafts.find((m) => m.channel === "email");
  if (firstEmail) {
    const approved = await approveMessage(db, user.id, firstEmail.id, {}, deps);
    const token = await getAccessToken(db, user.id, liveGoogle);
    const draft = await liveGoogle.getDraft(token, approved.gmailDraftId!);
    const msg = draft ? await liveGoogle.getMessage(token, draft.messageId) : null;
    const ok = !!msg && msg.to.join(",").toLowerCase().includes(firstEmail.toEmail!.toLowerCase()) && msg.labelIds.includes("DRAFT");
    results.push(["approving creates a Gmail draft to the lead", ok, `draft ${approved.gmailDraftId} to ${msg?.to.join(",")}`]);
  } else {
    results.push(["approving creates a Gmail draft to the lead", false, "no email draft to approve"]);
  }

  const target = drafts.find((m) => m.id !== firstEmail?.id && m.channel === "email") ?? drafts.find((m) => m.id !== firstEmail?.id);
  if (target) {
    await addFeedback(db, user.id, target.id, "Do not open with a greeting. Start with the reason, and keep it under 60 words.");
    const next = await draftLead(db, user.id, target.leadId, deps);
    const changed = !!next && next.generatedText !== target.generatedText;
    results.push(["a feedback note changes the next draft", changed, `${wordCount(target.generatedText)} words before, ${next ? wordCount(next.generatedText) : 0} after`]);
  }

  const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, user.id)).orderBy(desc(s.llmCalls.createdAt)).limit(40);
  const cost = calls.filter((c) => c.step === "draft_writer" || c.step === "quality_check").reduce((a, c) => a + c.costUsd, 0);
  console.log(`Drafting cost for this run: about $${cost.toFixed(3)}`);
  for (const [name, ok, detail] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
  process.exit(results.every((r) => r[1]) ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

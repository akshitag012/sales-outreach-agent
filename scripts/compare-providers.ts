/**
 * Live comparison of model providers on one user's saved ICP (for example portea@acme.test on the demo).
 * Copies the database once per provider, runs one research run of 5 leads, drafts each lead, and prints
 * cost per lead, LinkedIn match rate and the drafts. Spends real money on each provider.
 *
 *   PGDIR=<copy of the demo .pglite-demo> USE_FIXTURES=1 LIVE_MODEL=1 \
 *     pnpm tsx --env-file=.env.local scripts/compare-providers.ts portea@acme.test anthropic openrouter
 */
import { cpSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { createPgliteDb } from "@/db";
import { leads, llmCalls, messages, researchRuns, users } from "@/db/schema";
import { getGoogle } from "@/lib/google";
import { liveCheckUrl } from "@/lib/links";
import { createRun, executeRun } from "@/lib/services/research";
import { draftLeadMessages } from "@/lib/services/drafts";

async function runFor(provider: string, email: string) {
  process.env.LLM_PROVIDER = provider;
  const dir = mkdtempSync(join(tmpdir(), `compare-${provider}-`));
  cpSync(process.env.PGDIR!, dir, { recursive: true });
  const db = await createPgliteDb(dir);
  const user = await db.query.users.findFirst({ where: eq(users.email, email) });
  if (!user) throw new Error(`No user ${email}`);
  await db.update(users).set({ leadTarget: 5 }).where(eq(users.id, user.id));
  const google = await getGoogle();
  const t0 = Date.now();
  const run = await createRun(db, user.id);
  await executeRun(db, run.id, { google, checkUrl: liveCheckUrl });
  const done = (await db.query.researchRuns.findFirst({ where: eq(researchRuns.id, run.id) }))!;
  const rows = await db.select().from(leads).where(and(eq(leads.userId, user.id), eq(leads.runId, run.id)));
  for (const l of rows) {
    try {
      await draftLeadMessages(db, user.id, l.id, { google });
    } catch (e) {
      console.log(`  draft failed for ${l.company}: ${(e as Error).message.slice(0, 200)}`);
    }
  }
  const calls = await db.select().from(llmCalls).where(eq(llmCalls.userId, user.id));
  const runCalls = calls.filter((c) => c.runId === run.id);
  const draftCost = calls.filter((c) => !c.runId && c.createdAt.getTime() >= t0).reduce((a, c) => a + c.costUsd, 0);
  const msgs = await db.select().from(messages).where(eq(messages.userId, user.id));

  console.log(`\n================ ${provider.toUpperCase()} ================`);
  console.log(`status ${done.status}, ${rows.length} leads from ${done.attempts} attempts in ${Math.round((Date.now() - t0) / 1000)}s`);
  console.log(
    `research cost $${done.costUsd.toFixed(3)} (${rows.length ? `$${(done.costUsd / rows.length).toFixed(3)} per lead` : "no leads"}), drafting cost $${draftCost.toFixed(3)}`,
  );
  console.log(`models: ${[...new Set(runCalls.map((c) => c.model))].join(", ")}; failed calls ${runCalls.filter((c) => !c.ok).length}`);
  console.log(
    `LinkedIn found ${rows.filter((l) => l.linkedinUrl).length} of ${rows.length}; About with a sourced line ${rows.filter((l) => l.about?.some((a) => !a.guess)).length} of ${rows.length}`,
  );
  if (done.error) console.log(`last skip reason: ${done.error}`);
  for (const l of rows) {
    console.log(`\n* ${l.company}: ${l.stakeholderName}, ${l.title} (fit ${l.fitScore})`);
    console.log(`  why: ${l.reason} [${l.reasonDate ?? "no date"}] ${l.reasonUrl}`);
    console.log(`  LinkedIn: ${l.linkedinUrl ?? "not found"}`);
    for (const a of l.about ?? []) console.log(`  about: ${a.text} ${a.guess ? "[Guess]" : `[${a.url}]`}`);
    for (const m of msgs.filter((x) => x.leadId === l.id && x.status !== "superseded")) {
      console.log(`  ${m.channel} draft (${m.status}${m.quality && !m.quality.pass ? `: ${m.quality.reasons.join("; ")}` : ""}):`);
      console.log("    " + `${m.subject ? `Subject: ${m.subject}\n` : ""}${m.generatedText}`.replace(/\n/g, "\n    "));
    }
  }
}

(async () => {
  const [email, ...providers] = process.argv.slice(2);
  for (const p of providers.length ? providers : ["anthropic", "openrouter"]) await runFor(p, email!);
  process.exit(0);
})();

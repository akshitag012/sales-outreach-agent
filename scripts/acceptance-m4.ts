/**
 * M4 live acceptance run. Calls Google, Anthropic and (if the user set a key) Apollo or Hunter.
 *
 *   DATABASE_URL=... ENCRYPTION_KEY=... ANTHROPIC_API_KEY=... AUTH_GOOGLE_ID=... AUTH_GOOGLE_SECRET=... \
 *     pnpm tsx scripts/acceptance-m4.ts you@company.com
 *
 * The user must have signed in, connected Google and saved an ICP in the app first.
 * Checks: 10 leads in under 10 minutes, every reason link returns HTTP 200, no lead duplicates
 * an excluded company, no email without a source, and a second run stops at a tiny cost cap.
 */
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import * as s from "@/db/schema";
import { liveGoogle } from "@/lib/google/live";
import { liveCheckUrl } from "@/lib/links";
import { buildRunContext, createRun, executeRun } from "@/lib/services/research";

async function main() {
  const email = process.argv[2];
  if (!email) throw new Error("Usage: tsx scripts/acceptance-m4.ts <user email>");
  const db = await getDb();
  const user = await db.query.users.findFirst({ where: eq(s.users.email, email.toLowerCase()) });
  if (!user) throw new Error(`No user ${email}`);
  const deps = { google: liveGoogle, checkUrl: liveCheckUrl };
  const results: [string, boolean, string][] = [];

  const before = await buildRunContext(db, user.id, deps);
  const run = await createRun(db, user.id);
  const t0 = Date.now();
  await executeRun(db, run.id, deps);
  const minutes = (Date.now() - t0) / 60_000;
  const done = (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, run.id) }))!;
  const rows = await db.select().from(s.leads).where(eq(s.leads.runId, run.id));
  results.push(["10 leads", rows.length === 10, `${rows.length} leads, status ${done.status}`]);
  results.push(["under 10 minutes", minutes < 10, `${minutes.toFixed(1)} min, cost $${done.costUsd.toFixed(3)}`]);

  const bad: string[] = [];
  for (const l of rows) {
    const res = await fetch(l.reasonUrl!, { redirect: "follow" }).catch(() => null);
    if (res?.status !== 200) bad.push(`${l.company}: ${res?.status ?? "error"} ${l.reasonUrl}`);
  }
  results.push(["every reason link returns 200", bad.length === 0, bad.join("; ") || "all 200"]);

  const dups = rows.filter(
    (l) => before.excludedCompanies.includes(l.company.toLowerCase()) || (l.domain && before.excludedDomains.includes(l.domain)),
  );
  results.push(["no excluded company", dups.length === 0, dups.map((d) => d.company).join(", ") || "none"]);
  const noSource = rows.filter((l) => l.email && !l.emailSource);
  results.push(["no email without a source", noSource.length === 0, `${rows.filter((l) => l.email).length} emails`]);

  const capped = await createRun(db, user.id);
  await db.update(s.researchRuns).set({ costCapUsd: 0.05 }).where(eq(s.researchRuns.id, capped.id));
  await executeRun(db, capped.id, deps);
  const c = (await db.query.researchRuns.findFirst({ where: eq(s.researchRuns.id, capped.id) }))!;
  results.push(["stops at the cost cap", c.status === "stopped_cost_cap", `${c.leadsCompleted} leads, $${c.costUsd.toFixed(3)}`]);

  for (const [name, ok, detail] of results) console.log(`${ok ? "PASS" : "FAIL"}  ${name}  (${detail})`);
  process.exit(results.every((r) => r[1]) ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

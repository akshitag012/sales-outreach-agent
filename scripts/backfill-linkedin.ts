/**
 * Looks up LinkedIn profiles for saved leads that have none. Prints what it finds; saves only with --save.
 * A lead whose contact has changed is reported, never saved, because its message would go to someone else.
 * Uses the live model, about USD 0.01 a lead. Stop the app first: an embedded database has one user at a time.
 *
 *   DATABASE_URL=... pnpm tsx --env-file=.env.local scripts/backfill-linkedin.ts you@example.com [--all] [--save]
 */
import { and, eq } from "drizzle-orm";
import { createPgliteDb, getDb } from "@/db";
import { leads, users } from "@/db/schema";
import { findLinkedIn } from "@/lib/services/linkedin-lookup";

(async () => {
  const args = process.argv.slice(2);
  const email = args.find((a) => !a.startsWith("--"));
  const db = process.env.PGDIR ? await createPgliteDb(process.env.PGDIR) : await getDb();
  const user = await db.query.users.findFirst({ where: eq(users.email, email ?? "") });
  if (!user) throw new Error(`No user ${email}`);
  const rows = (await db.select().from(leads).where(eq(leads.userId, user.id))).filter((l) => args.includes("--all") || !l.linkedinUrl);
  const today = new Date().toISOString().slice(0, 10);
  let cost = 0;
  const count = { same: 0, replaced: 0, none: 0 };
  for (const l of rows) {
    const r = await findLinkedIn(db, { userId: user.id, runId: null, today }, { name: l.stakeholderName ?? "", title: l.title ?? "", company: l.company, domain: l.domain ?? "" });
    cost += r.costUsd;
    const kind = !r.hit ? "none" : r.hit.replaced ? "replaced" : "same";
    count[kind]++;
    console.log(`${kind.padEnd(8)} ${l.company}: ${l.stakeholderName}${r.hit?.replaced ? ` -> ${r.hit.name}, ${r.hit.title}` : ""} ${r.hit?.linkedinUrl ?? ""}${l.linkedinUrl ? `  (had ${l.linkedinUrl})` : ""}`);
    if (kind === "same" && args.includes("--save")) {
      await db.update(leads).set({ linkedinUrl: r.hit!.linkedinUrl, linkedinSource: r.hit!.linkedinSource }).where(and(eq(leads.userId, user.id), eq(leads.id, l.id)));
    }
  }
  console.log(`${rows.length} leads: ${count.same} found, ${count.replaced} contact changed, ${count.none} not found. Cost USD ${cost.toFixed(3)}`);
  process.exit(0);
})();

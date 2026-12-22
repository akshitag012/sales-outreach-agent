/**
 * Gives the sample accounts (portea@, coaching@) their sender name and signature in an existing database,
 * for accounts that connected before names were filled in on connect. Only fills empty values.
 *
 *   PGDIR=.pglite-demo pnpm tsx scripts/set-sample-senders.ts
 */
import { eq, like } from "drizzle-orm";
import { createPgliteDb } from "@/db";
import { users } from "@/db/schema";
import { SAMPLE_BUSINESSES } from "@/lib/google/sample-businesses";

(async () => {
  const db = await createPgliteDb(process.env.PGDIR!);
  for (const key of ["portea", "coaching"] as const) {
    const { sender } = SAMPLE_BUSINESSES[key];
    for (const u of await db.select().from(users).where(like(users.email, `${key}%`))) {
      const set = { ...(!u.name ? { name: sender.name } : {}), ...(!u.signature ? { signature: sender.signature } : {}) };
      if (Object.keys(set).length) await db.update(users).set(set).where(eq(users.id, u.id));
      console.log(`${u.email}: ${Object.keys(set).length ? "set" : "already had a name"}`);
    }
  }
  process.exit(0);
})();

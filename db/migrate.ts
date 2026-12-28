// Applies migrations to DATABASE_URL. Run with: pnpm db:migrate
import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import type { Db } from "@/db";
import * as schema from "@/db/schema";
import { refreshClosingLines } from "@/lib/services/closing-lines";

async function main() {
  // Migrations use the direct address when there is one: Neon's pooled one is for the app.
  const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
  if (!url || url.startsWith("pglite://")) {
    console.log("Embedded database: migrations run automatically on first use.");
    return;
  }
  const client = postgres(url, { max: 1 });
  await migrate(drizzle(client), { migrationsFolder: "db/migrations" });
  console.log("Migrations applied.");
  // Drafts that wait for review follow the baseline's closing line when it changes.
  const changed = await refreshClosingLines(drizzle(client, { schema }) as unknown as Db);
  console.log(`Closing line brought up to date in ${changed} waiting ${changed === 1 ? "draft" : "drafts"}.`);
  await client.end();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "./schema";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

const MIGRATIONS = path.join(process.cwd(), "db", "migrations");

type Holder = { db?: Promise<Db> };
const g = globalThis as unknown as { __salesDb?: Holder };

/**
 * Returns the app database. DATABASE_URL may be a Postgres URL (Neon in production)
 * or pglite://<dir> / pglite://memory for an embedded Postgres in local runs and tests.
 * Embedded databases are migrated on first use.
 */
export function getDb(): Promise<Db> {
  g.__salesDb ??= {};
  g.__salesDb.db ??= connect(process.env.DATABASE_URL ?? "");
  return g.__salesDb.db;
}

/** Replace the database, for tests. */
export function setDb(db: Db | undefined) {
  g.__salesDb = { db: db ? Promise.resolve(db) : undefined };
}

async function connect(url: string): Promise<Db> {
  if (!url) throw new Error("DATABASE_URL is not set");
  if (url.startsWith("pglite://")) {
    const target = url.slice("pglite://".length);
    return createPgliteDb(target === "memory" ? undefined : target);
  }
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const client = postgres(url, { prepare: false, max: 5 });
  return drizzle(client, { schema }) as unknown as Db;
}

export async function createPgliteDb(dataDir?: string): Promise<Db> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const client = new PGlite(dataDir);
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: MIGRATIONS });
  return db as unknown as Db;
}

export { schema };

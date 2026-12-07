import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { deleteAllUserData, disconnectGoogle, upsertUserOnSignIn } from "@/db/queries/users";
import { fixtureGoogle } from "@/lib/google/fixture";
import { seedUserGraph, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
});

describe("M1 acceptance: sign in and delete (A1, A3)", () => {
  it("sign in creates one users row per account", async () => {
    const first = await upsertUserOnSignIn(db, { email: "Founder@Example.com", name: "F" });
    const again = await upsertUserOnSignIn(db, { email: "founder@example.com" });
    expect(first.isNew).toBe(true);
    expect(again).toEqual({ id: first.id, isNew: false });
    const rows = await db.select().from(s.users);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.email).toBe("founder@example.com");
    const signup = await db.select().from(s.events).where(eq(s.events.type, "signed_up"));
    expect(signup).toHaveLength(1);
  });

  it("Delete all my data removes every row for that user and keeps other users", async () => {
    const a = await upsertUserOnSignIn(db, { email: "a@example.com" });
    const b = await upsertUserOnSignIn(db, { email: "b@example.com" });
    await seedUserGraph(db, a.id);
    await seedUserGraph(db, b.id);
    const google = fixtureGoogle();

    await deleteAllUserData(db, a.id, google);

    for (const table of s.userOwnedTables) {
      const rowsA = await db.select().from(table).where(eq(table.userId, a.id));
      const rowsB = await db.select().from(table).where(eq(table.userId, b.id));
      expect(rowsA, "rows left for deleted user").toHaveLength(0);
      expect(rowsB.length, "other user's rows").toBeGreaterThan(0);
    }
    expect(await db.select().from(s.users).where(eq(s.users.id, a.id))).toHaveLength(0);
    expect(await db.select().from(s.users).where(eq(s.users.id, b.id))).toHaveLength(1);
    expect(google.revoked).toEqual([`refresh-${a.id}`]);
  });

  it("every table with a user_id column is covered by delete", () => {
    const tables = Object.values(s).filter(
      (t): t is (typeof s.userOwnedTables)[number] =>
        typeof t === "object" && t !== null && "userId" in t && "id" in t,
    );
    for (const t of tables) expect(s.userOwnedTables).toContain(t);
  });

  it("Disconnect Google revokes and removes the connection only", async () => {
    const a = await upsertUserOnSignIn(db, { email: "a@example.com" });
    await seedUserGraph(db, a.id);
    const google = fixtureGoogle();
    await disconnectGoogle(db, a.id, google);
    expect(await db.select().from(s.googleConnections)).toHaveLength(0);
    expect(await db.select().from(s.leads)).toHaveLength(1);
    expect(google.revoked).toHaveLength(1);
  });
});

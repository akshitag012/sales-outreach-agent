import { expect, test } from "vitest";
import { researchRuns } from "@/db/schema";
import { searchesLeft } from "@/lib/services/search-limit";
import { createUser, testDb } from "../helpers";

const HOUR = 3_600_000;

test("Searches left: counts the last 24 hours, says when the next one can start, and only counts the user's own", async () => {
  const db = await testDb();
  const [a, b] = [await createUser(db, "limit@acme.test"), await createUser(db, "other@acme.test")];
  const now = new Date("2026-12-28T12:00:00Z");
  const ago = (hours: number) => new Date(now.getTime() - hours * HOUR);
  const run = (userId: string, hours: number) => db.insert(researchRuns).values({ userId, createdAt: ago(hours) });

  expect(await searchesLeft(db, a.id, now)).toEqual({ left: 3, at: null });

  await run(a.id, 30); // yesterday's search no longer counts
  await run(a.id, 20);
  await run(a.id, 5);
  await run(b.id, 1); // someone else's
  expect(await searchesLeft(db, a.id, now)).toEqual({ left: 1, at: null });

  await run(a.id, 1);
  expect(await searchesLeft(db, a.id, now)).toEqual({ left: 0, at: new Date(now.getTime() + 4 * HOUR) });
  expect(await searchesLeft(db, a.id, new Date(now.getTime() + 4 * HOUR + 1))).toEqual({ left: 1, at: null });
});

test("Searches left: one that never reached the model does not use up the day", async () => {
  const db = await testDb();
  const user = await createUser(db, "limit@acme.test");
  const now = new Date("2026-12-28T12:00:00Z");
  const failed = { userId: user.id, status: "failed" as const, createdAt: new Date(now.getTime() - HOUR) };
  await db.insert(researchRuns).values([failed, { ...failed, costUsd: 0.4 }, { ...failed, leadsCompleted: 1 }]);
  expect(await searchesLeft(db, user.id, now)).toEqual({ left: 1, at: null });
});

import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { setFixtureHandler } from "@/lib/llm/fixture";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { discoverClients } from "@/lib/services/discovery";
import { setupSteps, stepPath } from "@/lib/services/setup";
import { connectedUser, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => setFixtureHandler("client_discovery", undefined));

describe("what to look for in the inbox", () => {
  it("passes the user's focus to client discovery", async () => {
    const { user, google } = await connectedUser(db, "founder@acme.test");
    await db.update(s.users).set({ discoveryFocus: "only the corporate wellness work" }).where(eq(s.users.id, user.id));
    let seen = "";
    setFixtureHandler("client_discovery", (req) => {
      seen = JSON.stringify(req);
      return { json: { clients: [] } };
    });
    await discoverClients(db, user.id, google);
    expect(seen).toContain("only the corporate wellness work");
  });
});

describe("guided setup", () => {
  it("every step says why it matters and lives on its own page", async () => {
    const { user } = await connectedUser(db, "founder@acme.test");
    const steps = await setupSteps(db, user.id);
    expect(steps[0]!.done).toBe(true);
    for (const step of steps) expect(step.why.length).toBeGreaterThan(10);
    expect(new Set(steps.map(stepPath)).size).toBe(steps.length);
  });
});

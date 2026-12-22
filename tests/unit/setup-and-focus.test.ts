import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Db } from "@/db";
import * as s from "@/db/schema";
import { setFixtureHandler } from "@/lib/llm/fixture";
import { resetFixtureMailboxes } from "@/lib/google/fixture";
import { explainGoogleError } from "@/lib/google/live";
import { discoverClients } from "@/lib/services/discovery";
import { setupSteps, stepPath } from "@/lib/services/setup";
import { connectedUser, testDb } from "../helpers";

let db: Db;
beforeEach(async () => {
  db = await testDb();
  resetFixtureMailboxes();
});
afterEach(() => setFixtureHandler("client_discovery", undefined));

const reply = (status: number, body: unknown) => ({ status, text: async () => JSON.stringify(body) });

describe("Google errors say what to fix", () => {
  it("names the API that is turned off", async () => {
    const msg = await explainGoogleError(
      reply(403, { error: { message: "Gmail API has not been used in project 1 before or it is disabled.", details: [{ reason: "SERVICE_DISABLED" }] } }),
      "/gmail/v1/users/me/messages",
    );
    expect(msg).toMatch(/Gmail API is turned off/);
  });
  it("says to reconnect when a permission is missing", async () => {
    const msg = await explainGoogleError(reply(403, { error: { errors: [{ reason: "insufficientPermissions" }] } }), "/calendar/v3/calendars");
    expect(msg).toMatch(/Google Calendar API/);
    expect(msg).toMatch(/Reconnect/);
  });
  it("falls back to the status when the body is not JSON", async () => {
    const msg = await explainGoogleError({ status: 500, text: async () => "<html>" }, "/gmail/v1/x");
    expect(msg).toBe("Google API /gmail/v1/x failed with HTTP 500");
  });
});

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

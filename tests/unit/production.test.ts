import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as s from "@/db/schema";
import { mayUseApp } from "@/lib/access";
import { fixtureGoogle } from "@/lib/google/fixture";
import { liveGoogle } from "@/lib/google/live";
import { connectionState, getAccessToken, GoogleNotConnectedError, saveConnection } from "@/lib/google/tokens";
import { GoogleAccessEndedError } from "@/lib/google/types";
import { productionProblems } from "@/lib/production-check";
import { createUser, testDb } from "../helpers";

const good = {
  DATABASE_URL: "postgresql://u:secret-pw@ep-x-pooler.neon.tech/db",
  AUTH_SECRET: "x",
  AUTH_URL: "https://outreach.example.com",
  AUTH_GOOGLE_ID: "x",
  AUTH_GOOGLE_SECRET: "x",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  ALLOWED_EMAILS: "a@example.com",
  ADMIN_EMAILS: "a@example.com",
  INNGEST_EVENT_KEY: "x",
  INNGEST_SIGNING_KEY: "x",
  ANTHROPIC_API_KEY: "x",
};

describe("Production settings check", () => {
  it("passes a complete setup", () => {
    expect(productionProblems(good)).toEqual([]);
  });

  it("needs admins unless every user sets up their own workspace", () => {
    const noAdmins: Record<string, string | undefined> = { ...good, ADMIN_EMAILS: undefined };
    expect(productionProblems(noAdmins).join(" ")).toContain("ADMIN_EMAILS");
    expect(productionProblems({ ...noAdmins, SELF_SETUP: "1" })).toEqual([]);
  });

  it.each([
    [{ DATABASE_URL: "pglite://./.pglite" }, "DATABASE_URL"],
    [{ AUTH_URL: "http://localhost:3000" }, "AUTH_URL"],
    [{ ENCRYPTION_KEY: "short" }, "ENCRYPTION_KEY"],
    [{ ALLOWED_EMAILS: "" }, "ALLOWED_EMAILS"],
    [{ USE_FIXTURES: "1" }, "USE_FIXTURES"],
    [{ AUTH_TEST_LOGIN: "1" }, "AUTH_TEST_LOGIN"],
    [{ ANTHROPIC_API_KEY: "" }, "ANTHROPIC_API_KEY"],
    [{ LLM_PROVIDER: "openrouter" }, "OPENROUTER_API_KEY"],
    [{ LLM_PROVIDER: "openrouter", LLM_PROVIDER_DRAFT_WRITER: "anthropic", OPENROUTER_API_KEY: "x", ANTHROPIC_API_KEY: "" }, "ANTHROPIC_API_KEY"],
  ])("reports %o", (change, name) => {
    const problems = productionProblems({ ...good, ...change });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain(name);
  });

  it("never prints a value", () => {
    expect(productionProblems({ ...good, ENCRYPTION_KEY: "my-secret", DATABASE_URL: "mysql://u:secret-pw@x" }).join()).not.toMatch(/my-secret|secret-pw/);
  });
});

describe("Who may sign in", () => {
  it.each([
    ["ann@example.com", "ann@example.com, bob@example.com", true],
    ["Ann@Example.com", "ann@example.com", true],
    ["eve@example.com", "ann@example.com", false],
    ["eve@corp.test", "@corp.test", true],
    ["eve@notcorp.test", "@corp.test", false],
    ["eve@corp.test.evil.test", "@corp.test", false],
    ["eve@example.com", "*", true],
    ["eve@example.com", "", true],
    [null, "*", false],
  ])("%s with %s: %s", (email, list, ok) => {
    expect(mayUseApp(email, list)).toBe(ok);
  });
});

describe("Google access that has ended", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("tells an ended grant from a passing failure", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "invalid_grant" }, { status: 400 }));
    await expect(liveGoogle.refreshAccessToken("r")).rejects.toBeInstanceOf(GoogleAccessEndedError);
    vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
    await expect(liveGoogle.refreshAccessToken("r")).rejects.not.toBeInstanceOf(GoogleAccessEndedError);
  });

  it("asks the user to reconnect, keeps access through a passing failure, and recovers on reconnect", async () => {
    const db = await testDb();
    const user = await createUser(db, "a@example.com");
    const expired = { accessToken: "a", refreshToken: "r", expiresAt: new Date(Date.now() - 1000), scope: "x" };
    expect(await connectionState(db, user.id)).toBe("none");
    await saveConnection(db, user.id, expired, "a@example.com");

    const busy = { ...fixtureGoogle(), refreshAccessToken: async () => Promise.reject(new Error("503")) };
    await expect(getAccessToken(db, user.id, busy)).rejects.toThrow("503");
    expect(await connectionState(db, user.id)).toBe("connected");

    const ended = { ...fixtureGoogle(), refreshAccessToken: async () => Promise.reject(new GoogleAccessEndedError()) };
    await expect(getAccessToken(db, user.id, ended)).rejects.toBeInstanceOf(GoogleNotConnectedError);
    expect(await connectionState(db, user.id)).toBe("ended");
    expect(await db.select().from(s.googleConnections).where(eq(s.googleConnections.userId, user.id))).toHaveLength(1);

    await saveConnection(db, user.id, expired, "a@example.com");
    expect(await connectionState(db, user.id)).toBe("connected");
  });
});

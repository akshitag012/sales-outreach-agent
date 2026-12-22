import { describe, expect, it } from "vitest";
import { explainGoogleError } from "@/lib/google/live";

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
    expect(msg).toMatch(/Reconnect/);
  });
  it("otherwise shows Google's own message", async () => {
    const msg = await explainGoogleError(reply(403, { error: { message: "Request had insufficient authentication scopes." } }), "/gmail/v1/x");
    expect(msg).toContain("insufficient authentication scopes");
  });
  it("falls back to the status when the body is not JSON", async () => {
    expect(await explainGoogleError({ status: 500, text: async () => "<html>" }, "/gmail/v1/x")).toBe("Google API /gmail/v1/x failed with HTTP 500");
  });
});

describe("Gmail rate limits", () => {
  it("waits and tries again when Google says the app is reading too fast", async () => {
    const { liveGoogle, RATE_LIMIT_WAITS_MS } = await import("@/lib/google/live");
    const waits = [...RATE_LIMIT_WAITS_MS];
    RATE_LIMIT_WAITS_MS.splice(0, RATE_LIMIT_WAITS_MS.length, 1, 1, 1);
    let calls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls++;
      if (calls <= 2) {
        return new Response(JSON.stringify({ error: { message: "Quota exceeded for quota metric 'Total Query Cost'", errors: [{ reason: "rateLimitExceeded" }] } }), { status: 403 });
      }
      return new Response(JSON.stringify({ messages: [] }), { status: 200 });
    }) as typeof fetch;
    try {
      expect(await liveGoogle.searchMessages("t", "q", 10)).toEqual([]);
      expect(calls).toBe(3);
    } finally {
      globalThis.fetch = realFetch;
      RATE_LIMIT_WAITS_MS.splice(0, RATE_LIMIT_WAITS_MS.length, ...waits);
    }
  });
  it("does not retry other refusals", async () => {
    const { liveGoogle } = await import("@/lib/google/live");
    let calls = 0;
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      calls++;
      return new Response(JSON.stringify({ error: { errors: [{ reason: "insufficientPermissions" }] } }), { status: 403 });
    }) as typeof fetch;
    try {
      await expect(liveGoogle.searchMessages("t", "q", 10)).rejects.toThrow(/Reconnect/);
      expect(calls).toBe(1);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
  it("explains a quota error in plain words", async () => {
    const msg = await explainGoogleError(
      reply(403, { error: { message: "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'" } }),
      "/gmail/v1/users/me/messages",
    );
    expect(msg).toMatch(/Wait a couple of minutes/);
  });
});

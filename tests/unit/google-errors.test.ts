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

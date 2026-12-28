import { afterEach, describe, expect, it, vi } from "vitest";
import { canSetUp, homeFor, roleOf } from "@/lib/roles";

afterEach(() => vi.unstubAllEnvs());

describe("Roles", () => {
  it("admins set up workspaces; everyone else gets the user view unless SELF_SETUP is on", () => {
    vi.stubEnv("ADMIN_EMAILS", "Boss@Example.com, other@example.com");
    vi.stubEnv("SELF_SETUP", "");
    expect(roleOf("boss@example.com")).toBe("admin");
    expect(roleOf("user@example.com")).toBe("user");
    expect(roleOf(null)).toBe("user");
    expect(canSetUp("user")).toBe(false);
    expect(homeFor("user")).toBe("/outreach");
    expect(homeFor("admin")).toBe("/setup");
    vi.stubEnv("SELF_SETUP", "1");
    expect(roleOf("user@example.com")).toBe("self_setup");
    expect(homeFor("self_setup")).toBe("/setup");
  });
});

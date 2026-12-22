import { afterEach, describe, expect, it, vi } from "vitest";
import { openRouterTransport } from "@/lib/llm/openrouter";

afterEach(() => vi.unstubAllGlobals());

const req = { step: "client_discovery", model: "m", system: "s", user: "u", maxTokens: 100 };

describe("OpenRouter leaves room for the answer", () => {
  it("asks for low reasoning effort on steps without web search", async () => {
    process.env.OPENROUTER_API_KEY = "k";
    let sent: Record<string, unknown> = {};
    vi.stubGlobal("fetch", async (_u: string, init: RequestInit) => {
      sent = JSON.parse(String(init.body));
      return new Response(JSON.stringify({ choices: [{ message: { content: "{}" }, finish_reason: "stop" }], usage: {} }));
    });
    await openRouterTransport.complete(req);
    expect(sent.reasoning).toEqual({ effort: "low" });
  });
  it("says the model ran out of room instead of failing on an empty reply", async () => {
    process.env.OPENROUTER_API_KEY = "k";
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ choices: [{ message: { content: "" }, finish_reason: "length" }], usage: { cost: 0.01 } })));
    await expect(openRouterTransport.complete(req)).rejects.toThrow(/used all 100 tokens/);
  });
});

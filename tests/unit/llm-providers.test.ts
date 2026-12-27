import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as s from "@/db/schema";
import { eq } from "drizzle-orm";
import { modelFor, runStep, setTransport, OPENROUTER_DEFAULTS } from "@/lib/llm";
import { collectSearchResults, openRouterTransport } from "@/lib/llm/openrouter";
import { createUser, testDb } from "../helpers";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
  setTransport(undefined);
});

/** A recorded-style OpenRouter chat completion with a web search. */
const RECORDED = {
  id: "gen-1",
  model: "deepseek/deepseek-v4.1-flash",
  choices: [
    {
      finish_reason: "stop",
      message: {
        role: "assistant",
        content: '{"ok": true, "note": "see https://made-up-by-model.test"}',
        annotations: [
          { type: "url_citation", url_citation: { url: "https://news.example.test/a", title: "Medicover launches Homeward", start_index: 0, end_index: 5 } },
          { type: "url_citation", url_citation: { url: "https://www.linkedin.com/in/neeraj-lal", title: "Neeraj Lal - Medicover | LinkedIn" } },
        ],
      },
    },
  ],
  usage: { prompt_tokens: 12000, completion_tokens: 800, cost: 0.0123, server_tool_use_details: { web_search_requests: 3 } },
};

describe("LLM providers", () => {
  it("defaults to Anthropic and switches the whole app or one step by environment variable", () => {
    delete process.env.LLM_PROVIDER;
    expect(modelFor("sonnet", "lead_research")).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
    process.env.LLM_PROVIDER = "openrouter";
    expect(modelFor("sonnet", "lead_research")).toEqual({ provider: "openrouter", model: OPENROUTER_DEFAULTS.strong });
    expect(modelFor("haiku", "quality_check")).toEqual({ provider: "openrouter", model: OPENROUTER_DEFAULTS.fast });
    process.env.LLM_MODEL_LEAD_RESEARCH = "moonshotai/kimi-k3.1-pro";
    expect(modelFor("sonnet", "lead_research").model).toBe("moonshotai/kimi-k3.1-pro");
    process.env.LLM_PROVIDER_DRAFT_WRITER = "anthropic";
    expect(modelFor("sonnet", "draft_writer")).toEqual({ provider: "anthropic", model: "claude-sonnet-5-5" });
  });

  it("OpenRouter: sends the web search server tool with the chosen engine and reads text, search results, usage and real cost", async () => {
    process.env.OPENROUTER_API_KEY = "test-key";
    process.env.OPENROUTER_SEARCH_ENGINE = "exa";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(RECORDED), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await openRouterTransport.complete({ step: "lead_research", model: "deepseek/deepseek-v4.1-flash", system: "sys", user: "hi", maxTokens: 100, webSearch: { maxUses: 10 } });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer test-key");
    const body = JSON.parse(init.body as string);
    expect(body.tools).toEqual([{ type: "openrouter:web_search", parameters: { engine: "exa", max_results: 5, max_uses: 10, max_total_results: 50 } }]);
    expect(body.messages.map((m: { role: string }) => m.role)).toEqual(["system", "user"]);
    expect(fetchMock).toHaveBeenCalledTimes(1); // the app calls OpenRouter only, never a result page

    expect(res).toMatchObject({ inputTokens: 12000, outputTokens: 800, webSearches: 3, costUsd: 0.0123 });
    // Search results come from the response's citations, never from URLs the model wrote in its text.
    expect(res.searchResults.map((r) => r.url)).toEqual(["https://news.example.test/a", "https://www.linkedin.com/in/neeraj-lal"]);
    expect(res.searchResults[1]!.title).toContain("LinkedIn");
  });

  it("OpenRouter: no web search tool when the step does not search, and a clear error without a key", async () => {
    delete process.env.OPENROUTER_API_KEY;
    await expect(openRouterTransport.complete({ step: "x", model: "m", system: "s", user: "u", maxTokens: 10 })).rejects.toThrow("OPENROUTER_API_KEY is not set");
    process.env.OPENROUTER_API_KEY = "k";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(RECORDED), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await openRouterTransport.complete({ step: "x", model: "m", system: "s", user: "u", maxTokens: 10 });
    expect(JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string).tools).toBeUndefined();
    expect(res.searchResults).toEqual([]);
  });

  it("also reads search results returned as result objects", () => {
    const r = collectSearchResults([{ message: { content: "x", tool_results: [{ results: [{ url: "https://a.test/1", title: "A", published_date: "2026-11-01" }] }] } }]);
    expect(r).toEqual([{ url: "https://a.test/1", title: "A", pageAge: "2026-11-01" }]);
  });

  it("logs the provider's real cost for each call, keeping the Zod check and one retry", async () => {
    const db = await testDb();
    const u = await createUser(db, "llm@acme.test");
    let n = 0;
    setTransport({
      complete: async (req) => ({ text: n++ === 0 ? "not json" : '{"a": 1}', model: req.model, inputTokens: 10, outputTokens: 5, webSearches: 0, searchResults: [], costUsd: 0.001 }),
    });
    process.env.LLM_PROVIDER = "openrouter";
    const res = await runStep(db, { userId: u.id, prompt: { id: "test_step", version: "1", system: "s", user: () => "u" }, vars: {}, schema: z.object({ a: z.number() }), tier: "haiku" });
    expect(res.data).toEqual({ a: 1 });
    expect(res.costUsd).toBeCloseTo(0.002, 6);
    const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, u.id));
    expect(calls.map((c) => [c.model, c.ok, c.costUsd])).toEqual([
      [OPENROUTER_DEFAULTS.fast, false, 0.001],
      [OPENROUTER_DEFAULTS.fast, true, 0.001],
    ]);
  });

  it("falls back to OPENROUTER_MODEL_FALLBACK on the strong tier only, and logs the model that answered", async () => {
    process.env.LLM_PROVIDER = "openrouter";
    process.env.OPENROUTER_MODEL_FALLBACK = "moonshotai/kimi-k3.1-pro";
    expect(modelFor("sonnet", "lead_research")).toEqual({ provider: "openrouter", model: OPENROUTER_DEFAULTS.strong, fallbacks: ["moonshotai/kimi-k3.1-pro"] });
    expect(modelFor("haiku", "quality_check")).toEqual({ provider: "openrouter", model: OPENROUTER_DEFAULTS.fast });
    process.env.LLM_MODEL_PERSON_PROFILE = "z-ai/glm-5.4";
    expect(modelFor("sonnet", "person_profile")).toEqual({ provider: "openrouter", model: "z-ai/glm-5.4" });

    // The request lists both models; OpenRouter tries them in order.
    process.env.OPENROUTER_API_KEY = "k";
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ ...RECORDED, model: "moonshotai/kimi-k3.1-pro" }), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const res = await openRouterTransport.complete({ step: "x", model: "a/primary", fallbackModels: ["moonshotai/kimi-k3.1-pro"], system: "s", user: "u", maxTokens: 10 });
    const body = JSON.parse((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(body.models).toEqual(["a/primary", "moonshotai/kimi-k3.1-pro"]);
    expect(body.model).toBeUndefined();
    expect(res.model).toBe("moonshotai/kimi-k3.1-pro");

    // runStep passes the fallback on, reserves for the dearer model, and logs the one that answered.
    const db = await testDb();
    const u = await createUser(db, "fallback@acme.test");
    let sent: unknown;
    setTransport({
      complete: async (req) => {
        sent = req.fallbackModels;
        return { text: '{"a": 1}', model: "moonshotai/kimi-k3.1-pro", inputTokens: 10, outputTokens: 5, webSearches: 0, searchResults: [], costUsd: 0.004 };
      },
    });
    const step = { userId: u.id, prompt: { id: "lead_research", version: "1", system: "s", user: () => "u" }, vars: {}, schema: z.object({ a: z.number() }), tier: "sonnet" as const, maxTokens: 1000 };
    // 1,000 output tokens cost $0.00048 on DeepSeek and $0.008 on Kimi: a $0.005 budget fits only the first.
    await expect(runStep(db, { ...step, budgetUsd: 0.005 })).rejects.toThrow("not run");
    await runStep(db, { ...step, budgetUsd: 0.05 });
    expect(sent).toEqual(["moonshotai/kimi-k3.1-pro"]);
    const calls = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, u.id));
    expect(calls.map((c) => [c.model, c.ok, c.costUsd])).toEqual([["moonshotai/kimi-k3.1-pro", true, 0.004]]);
  });
});

import { normalizeUrl } from "@/lib/links";
describe("URL matching against search results", () => {
  it("treats http and https, and www, as the same page", () => {
    expect(normalizeUrl("http://deccanherald.com/a/b/")).toBe(normalizeUrl("https://www.deccanherald.com/a/b"));
    expect(normalizeUrl("https://x.test/p?utm_source=n#top")).toBe(normalizeUrl("https://x.test/p"));
  });
});

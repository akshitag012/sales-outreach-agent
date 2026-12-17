/**
 * OpenRouter adapter: OpenAI-compatible Chat Completions with open-weight models (plain fetch, no SDK).
 * Web search runs on OpenRouter's server tool (openrouter:web_search); the app itself fetches no web page.
 * OpenRouter reports the real cost of each request, search included, in usage.cost.
 */
import type { LlmRequest, LlmResponse, LlmTransport, SearchResult } from "./types";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

type Json = Record<string, unknown>;

/** Search results OpenRouter returns: url_citation annotations, plus any { url, title } result objects. */
export function collectSearchResults(body: unknown): SearchResult[] {
  const out = new Map<string, SearchResult>();
  const add = (url: unknown, title: unknown, date?: unknown) => {
    if (typeof url !== "string" || !/^https?:\/\//.test(url) || out.has(url)) return;
    out.set(url, {
      url,
      title: typeof title === "string" ? title : undefined,
      pageAge: typeof date === "string" ? date : undefined,
    });
  };
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Json;
    if (o.type === "url_citation" && o.url_citation && typeof o.url_citation === "object") {
      const c = o.url_citation as Json;
      add(c.url, c.title, c.published_date ?? c.date);
    } else if (typeof o.url === "string" && ("title" in o || "snippet" in o || "content" in o)) {
      add(o.url, o.title, o.published_date ?? o.publishedDate ?? o.date ?? o.page_age);
    }
    for (const [k, child] of Object.entries(o)) {
      // The model's own text is not a search result.
      if (k === "content" && typeof child === "string") continue;
      walk(child);
    }
  };
  walk(body);
  return [...out.values()];
}

export const openRouterTransport: LlmTransport = {
  async complete(req: LlmRequest): Promise<LlmResponse> {
    const key = process.env.OPENROUTER_API_KEY;
    if (!key) throw new Error("OPENROUTER_API_KEY is not set");
    const body: Json = {
      model: req.model,
      max_tokens: req.maxTokens,
      messages: [
        { role: "system", content: req.system },
        { role: "user", content: req.user },
      ],
      usage: { include: true },
    };
    if (req.webSearch) {
      body.tools = [
        {
          type: "openrouter:web_search",
          parameters: {
            engine: process.env.OPENROUTER_SEARCH_ENGINE ?? "parallel",
            max_results: 5,
            max_uses: req.webSearch.maxUses,
            max_total_results: req.webSearch.maxUses * 5,
          },
        },
      ];
      body.max_tool_calls = req.webSearch.maxUses;
    }
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Sales outreach agent" },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    const text = await res.text();
    if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${text.slice(0, 300)}`);
    const json = JSON.parse(text) as {
      model?: string;
      choices?: { message?: { content?: string | null }; finish_reason?: string }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; server_tool_use_details?: { web_search_requests?: number } };
      error?: { message?: string };
    };
    if (json.error) throw new Error(`OpenRouter: ${json.error.message ?? "error"}`);
    const content = json.choices?.[0]?.message?.content ?? "";
    return {
      text: typeof content === "string" ? content : "",
      model: json.model ?? req.model,
      inputTokens: json.usage?.prompt_tokens ?? 0,
      outputTokens: json.usage?.completion_tokens ?? 0,
      webSearches: json.usage?.server_tool_use_details?.web_search_requests ?? 0,
      searchResults: req.webSearch ? collectSearchResults(json.choices) : [],
      finishReason: json.choices?.[0]?.finish_reason,
      costUsd: typeof json.usage?.cost === "number" ? json.usage.cost : undefined,
    };
  },
};

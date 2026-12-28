import Anthropic from "@anthropic-ai/sdk";
import { pdfPages } from "./pdf";
import { ceilingUsd, costUsd } from "./pricing";
import type { LlmRequest, LlmResponse, LlmTransport, SearchResult } from "./types";

/** A reply that cannot be used but was billed. */
export class BilledError extends Error {
  constructor(
    message: string,
    public costUsd: number,
  ) {
    super(message);
  }
}
export class LlmRefusalError extends BilledError {}

let client: Anthropic | undefined;

/** Documents go before the text, as Anthropic advises for PDFs. */
function content(req: LlmRequest): string | Anthropic.Beta.BetaContentBlockParam[] {
  if (!req.documents?.length) return req.user;
  return [
    ...req.documents.map((d) => ({
      type: "document" as const,
      title: d.name.slice(0, 200),
      source: { type: "base64" as const, media_type: d.mediaType, data: Buffer.from(d.data).toString("base64") },
    })),
    { type: "text" as const, text: req.user },
  ];
}

export const liveTransport: LlmTransport = {
  async complete(req: LlmRequest): Promise<LlmResponse> {
    client ??= new Anthropic();
    const isHaiku = req.model.includes("haiku");
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: content(req) }];
    const out: LlmResponse = {
      text: "",
      model: req.model,
      inputTokens: 0,
      outputTokens: 0,
      webSearches: 0,
      searchResults: [],
    };

    // Web search turns can pause; resume up to 5 times.
    for (let turn = 0; turn < 6; turn++) {
      // max_uses counts per request, so a resumed turn gets only the searches that are left.
      const searchesLeft = Math.max(1, (req.webSearch?.maxUses ?? 0) - out.webSearches);
      const tools: Anthropic.Beta.BetaToolUnion[] = req.webSearch
        ? [{ type: "web_search_20260209", name: "web_search", max_uses: searchesLeft, ...(req.webSearch.allowedDomains ? { allowed_domains: req.webSearch.allowedDomains } : {}) }]
        : [];
      const stream = client.beta.messages.stream({
        model: req.model,
        max_tokens: req.maxTokens,
        system: req.system,
        messages,
        ...(tools.length ? { tools } : {}),
        output_config: { effort: isHaiku || req.quick ? "low" : "medium" },
        // Refusal fallback (server side). Haiku has no server-side fallback.
        ...(isHaiku ? {} : { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const }),
      }, req.signal ? { signal: req.signal } : undefined);
      const res = await stream.finalMessage();
      out.model = res.model;
      out.finishReason = res.stop_reason ?? undefined;
      out.inputTokens += res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0);
      out.outputTokens += res.usage.output_tokens;
      out.webSearches += res.usage.server_tool_use?.web_search_requests ?? 0;
      for (const block of res.content) {
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) {
            out.searchResults.push({ url: r.url, title: r.title, pageAge: r.page_age ?? undefined } satisfies SearchResult);
          }
        }
      }
      const spent = costUsd(out.model, out.inputTokens, out.outputTokens, out.webSearches);
      if (res.stop_reason === "refusal") throw new LlmRefusalError(`The model declined the ${req.step} step`, spent);
      if (res.stop_reason === "pause_turn") {
        const next = ceilingUsd("anthropic", req.model, {
          // The resumed turn reads everything so far again.
          promptChars: (res.usage.input_tokens + (res.usage.cache_read_input_tokens ?? 0) + res.usage.output_tokens) * 3,
          maxTokens: req.maxTokens,
          searches: Math.max(1, (req.webSearch?.maxUses ?? 0) - out.webSearches),
          pdfPages: pdfPages(req.documents),
        });
        if (req.budgetUsd !== undefined && spent + next > req.budgetUsd) {
          throw new BilledError(`The ${req.step} step stopped before it could pass the cost cap`, spent);
        }
        messages.push({ role: "assistant", content: res.content });
        continue;
      }
      out.text = res.content
        .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n");
      return out;
    }
    throw new BilledError(`The ${req.step} step paused too many times`, costUsd(out.model, out.inputTokens, out.outputTokens, out.webSearches));
  },
};

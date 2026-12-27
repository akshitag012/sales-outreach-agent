/** "sonnet" is the strong tier (research, drafting), "haiku" the fast one (checks, small steps). */
export type ModelTier = "sonnet" | "haiku";
export type Provider = "anthropic" | "openrouter";

export type LlmRequest = {
  step: string;
  model: string;
  /** OpenRouter only: models to try in order when the first errors or is unavailable. */
  fallbackModels?: string[];
  system: string;
  user: string;
  maxTokens: number;
  /** Web search server tool (research only). The app never adds web fetch, so no page is loaded by the app. */
  webSearch?: { maxUses: number; /** Fewest searches worth paying for. With less money left the step is not run. Default 1. */ minUses?: number; /** Only return results from these domains. */ allowedDomains?: string[]; maxResults?: number };
  /** Money left for this request. An adapter that needs several paid turns stops before one that may not fit. */
  budgetUsd?: number;
  /** Cancels the request. The app does not set it; the eval bench uses it for timeouts. */
  signal?: AbortSignal;
};

export type SearchResult = { url: string; title?: string; pageAge?: string; /** The search engine's excerpt of the page, when the provider returns it. */ excerpt?: string };

export type LlmResponse = {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  searchResults: SearchResult[];
  /** The provider's own figure for this request, search included, when it reports one (OpenRouter). */
  costUsd?: number;
  /** Why the model stopped, as the provider reports it (for example "length" when the reply was cut off). */
  finishReason?: string;
};

export interface LlmTransport {
  complete(req: LlmRequest): Promise<LlmResponse>;
}

/** A versioned prompt. Input data goes inside <input> tags as JSON. */
export type Prompt<V> = {
  id: string;
  version: string;
  system: string;
  user: (vars: V) => string;
};

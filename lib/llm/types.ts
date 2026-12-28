/** "sonnet" is the strong tier (research, drafting), "haiku" the fast one (checks, small steps). */
export type ModelTier = "sonnet" | "haiku";
export type Provider = "anthropic" | "openrouter";

/** A PDF the model reads along with the prompt. */
export type LlmDocument = { name: string; mediaType: "application/pdf"; data: Uint8Array };

export type LlmRequest = {
  step: string;
  model: string;
  /** OpenRouter only: models to try in order when the first errors or is unavailable. */
  fallbackModels?: string[];
  system: string;
  user: string;
  documents?: LlmDocument[];
  maxTokens: number;
  /** Web search server tool (research only). The app never adds web fetch, so no page is loaded by the app. */
  webSearch?: { maxUses: number; /** Fewest searches worth paying for. With less money left the step is not run. Default 1. */ minUses?: number; /** Only return results from these domains. */ allowedDomains?: string[]; maxResults?: number };
  /** The step sorts and rewrites what it is given, so the model answers without thinking first: about 3 seconds in place of 20. */
  quick?: boolean;
  /** Money left for this request. An adapter that needs several paid turns stops before one that may not fit. */
  budgetUsd?: number;
  /** Cancels the request: runStep's timeoutMs, and the eval bench. */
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
  /** The words the provider read out of the documents, when it returns them (OpenRouter). */
  documentText?: string;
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

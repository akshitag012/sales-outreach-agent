/** "sonnet" is the strong tier (research, drafting), "haiku" the fast one (checks, small steps). */
export type ModelTier = "sonnet" | "haiku";
export type Provider = "anthropic" | "openrouter";

export type LlmRequest = {
  step: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
  /** Web search server tool (research only). The app never adds web fetch, so no page is loaded by the app. */
  webSearch?: { maxUses: number };
};

export type SearchResult = { url: string; title?: string; pageAge?: string };

export type LlmResponse = {
  text: string;
  model: string;
  inputTokens: number;
  outputTokens: number;
  webSearches: number;
  searchResults: SearchResult[];
  /** The provider's own figure for this request, search included, when it reports one (OpenRouter). */
  costUsd?: number;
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

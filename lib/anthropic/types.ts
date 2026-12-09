export type ModelTier = "sonnet" | "haiku";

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

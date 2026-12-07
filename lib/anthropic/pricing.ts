/** USD per million tokens. Update when Anthropic pricing changes. */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-opus-5-5": { input: 4, output: 20 },
};
/** USD per web search request. */
export const WEB_SEARCH_PRICE = 10 / 1000;

export function costUsd(model: string, inputTokens: number, outputTokens: number, webSearches = 0) {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"]!;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000 + webSearches * WEB_SEARCH_PRICE;
}

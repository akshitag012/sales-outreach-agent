/**
 * USD per million tokens, used when the provider does not report the cost itself.
 * OpenRouter reports real cost per request; the open-model rows are a fallback (prices on 14 Dec 2026).
 */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "deepseek/deepseek-v4.1-flash": { input: 0.05, output: 0.48 },
  "qwen/qwen4-35b-a3b": { input: 0.02, output: 0.14 },
};
/** USD per web search request. */
export const WEB_SEARCH_PRICE = 10 / 1000;

export function costUsd(model: string, inputTokens: number, outputTokens: number, webSearches = 0) {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"]!;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000 + webSearches * WEB_SEARCH_PRICE;
}

/**
 * USD per million tokens, used when the provider does not report the cost itself.
 * OpenRouter reports real cost per request; the open-model rows are a fallback (prices on 14 Dec 2026).
 */
const PRICES: Record<string, { input: number; output: number }> = {
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-opus-5-6": { input: 4, output: 20 },
  "claude-fable-5-2": { input: 8, output: 40 },
  "deepseek/deepseek-v4.1-flash": { input: 0.05, output: 0.48 },
  "qwen/qwen4-35b-a3b": { input: 0.02, output: 0.14 },
  "moonshotai/kimi-k3.1-pro": { input: 0.3, output: 8 },
};
/**
 * Tokens one web search adds to a request, counted as the provider bills them: earlier results are read again on
 * every later search. The most seen in 32 live research calls (14 and 17 Dec 2026) was 16,000 on Claude and 26,000 on
 * OpenRouter, so these are close to double.
 */
const TOKENS_PER_SEARCH = { anthropic: 30_000, openrouter: 50_000 } as const;
/** OpenRouter applies max_tokens to each step of a search loop, not to the whole request. */
const OUTPUT_FACTOR = { anthropic: 1, openrouter: 3 } as const;

/**
 * Tokens one PDF page adds. Claude reads the text (up to 3,000) and a picture of the page (up to 1,568); OpenRouter's
 * engines pass on text only.
 */
const TOKENS_PER_PDF_PAGE = { anthropic: 4_600, openrouter: 3_000 } as const;
/** USD per page OpenRouter's mistral-ocr engine reads. The text engine is free. */
export const OCR_PRICE = 2 / 1000;

/** The most one request should cost. The run cap is enforced against this, not against an average. */
export function ceilingUsd(provider: "anthropic" | "openrouter", model: string, o: { promptChars: number; maxTokens: number; searches: number; pdfPages?: number; ocr?: boolean }) {
  // 3 characters per token is on the high side for English and JSON.
  const input = Math.ceil(o.promptChars / 3) + o.searches * TOKENS_PER_SEARCH[provider] + (o.pdfPages ?? 0) * TOKENS_PER_PDF_PAGE[provider];
  const output = o.maxTokens * (o.searches > 0 ? OUTPUT_FACTOR[provider] : 1);
  return costUsd(model, input, output, o.searches) + (o.ocr ? (o.pdfPages ?? 0) * OCR_PRICE : 0);
}

/** USD per web search request. */
export const WEB_SEARCH_PRICE = 10 / 1000;

export function costUsd(model: string, inputTokens: number, outputTokens: number, webSearches = 0) {
  const p = PRICES[model] ?? PRICES["claude-sonnet-5-5"]!;
  return (inputTokens * p.input + outputTokens * p.output) / 1_000_000 + webSearches * WEB_SEARCH_PRICE;
}

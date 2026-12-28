/**
 * Fixture LLM transport for tests and USE_FIXTURES=1 runs. Each step has a deterministic
 * handler that reads the prompt's <input> block and returns the JSON a model would.
 * Tests can override a step with setFixtureHandler().
 */
import { readInput } from "./index";
import type { LlmRequest, LlmResponse, LlmTransport, SearchResult } from "./types";

export type FixtureReply = { json: unknown; searchResults?: SearchResult[]; webSearches?: number; /** What was read out of a PDF. */ documentText?: string } | { text: string };
export type FixtureHandler = (req: LlmRequest) => FixtureReply | Promise<FixtureReply>;

const g = globalThis as unknown as { __llmHandlers?: Map<string, FixtureHandler>; __llmLog?: LlmRequest[]; __llmDelays?: Map<string, number> };
const handlers = () => (g.__llmHandlers ??= new Map());
export const fixtureLog = () => (g.__llmLog ??= []);

export function setFixtureHandler(step: string, h: FixtureHandler | undefined) {
  if (h) handlers().set(step, h);
  else handlers().delete(step);
}

const delays = () => (g.__llmDelays ??= new Map());

/** Makes a step take this long, so a test can look at the page while it runs. 0 removes the delay. */
export function setFixtureDelay(step: string, ms: number) {
  if (ms > 0) delays().set(step, ms);
  else delays().delete(step);
}

export function registerDefaultHandler(step: string, h: FixtureHandler) {
  defaults.set(step, h);
}

const defaults = new Map<string, FixtureHandler>();

export const fixtureTransport: LlmTransport = {
  async complete(req) {
    fixtureLog().push(req);
    await import("./fixture-handlers");
    const h = handlers().get(req.step) ?? defaults.get(req.step);
    if (!h) throw new Error(`No fixture handler for step ${req.step}`);
    const wait = delays().get(req.step);
    if (wait) await new Promise((r) => setTimeout(r, wait));
    const reply = await h(req);
    const text = "text" in reply ? reply.text : "```json\n" + JSON.stringify(reply.json) + "\n```";
    const res: LlmResponse = {
      text,
      model: req.model,
      inputTokens: Math.ceil((req.system.length + req.user.length) / 4),
      outputTokens: Math.ceil(text.length / 4),
      webSearches: "text" in reply ? 0 : (reply.webSearches ?? 0),
      searchResults: "text" in reply ? [] : (reply.searchResults ?? []),
      ...("documentText" in reply ? { documentText: reply.documentText } : {}),
    };
    return res;
  },
};

export { readInput };

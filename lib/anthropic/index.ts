/**
 * The only module that talks to the Anthropic API. Every LLM step:
 * - renders a versioned prompt from /prompts,
 * - returns JSON validated against a Zod schema (one retry on invalid output),
 * - records tokens, cost and prompt version in llm_calls.
 */
import type { z } from "zod";
import type { Db } from "@/db";
import { llmCalls } from "@/db/schema";
import { costUsd } from "./pricing";
import type { LlmResponse, LlmTransport, ModelTier, Prompt } from "./types";
import { liveTransport } from "./live";

export type * from "./types";

const g = globalThis as unknown as { __llm?: LlmTransport };

export function setTransport(t: LlmTransport | undefined) {
  g.__llm = t;
}

async function transport(): Promise<LlmTransport> {
  if (g.__llm) return g.__llm;
  // LIVE_MODEL=1 keeps sample Google, email lookup and mail but calls the real model (a demo with real drafts).
  if (process.env.USE_FIXTURES === "1" && process.env.LIVE_MODEL !== "1") {
    const { fixtureTransport } = await import("./fixture");
    g.__llm = fixtureTransport;
    return g.__llm;
  }
  return liveTransport;
}

export function modelFor(tier: ModelTier) {
  return tier === "haiku"
    ? (process.env.ANTHROPIC_MODEL_HAIKU ?? "claude-haiku-5-5")
    : (process.env.ANTHROPIC_MODEL_SONNET ?? "claude-sonnet-5-5");
}

export class LlmStepError extends Error {
  constructor(
    public step: string,
    message: string,
  ) {
    super(`${step}: ${message}`);
  }
}

/** Pulls the JSON value out of a model reply (fenced block or first brace to last brace). */
export function extractJson(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ?? text;
  const start = candidate.search(/[[{]/);
  if (start < 0) throw new Error("No JSON in the reply");
  const open = candidate[start];
  const end = candidate.lastIndexOf(open === "{" ? "}" : "]");
  return JSON.parse(candidate.slice(start, end + 1));
}

export type StepResult<T> = { data: T; response: LlmResponse; costUsd: number };

export async function runStep<V, S extends z.ZodType>(
  db: Db,
  opts: {
    userId: string;
    runId?: string | null;
    prompt: Prompt<V>;
    vars: V;
    schema: S;
    tier: ModelTier;
    maxTokens?: number;
    webSearch?: { maxUses: number };
  },
): Promise<StepResult<z.infer<S>>> {
  const t = await transport();
  const model = modelFor(opts.tier);
  const base = opts.prompt.user(opts.vars);
  let user = base;
  let total = 0;
  let lastError = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    let response: LlmResponse | undefined;
    try {
      response = await t.complete({
        step: opts.prompt.id,
        model,
        system: opts.prompt.system,
        user,
        maxTokens: opts.maxTokens ?? 8000,
        webSearch: opts.webSearch,
      });
      const cost = costUsd(response.model, response.inputTokens, response.outputTokens, response.webSearches);
      total += cost;
      const parsed = opts.schema.safeParse(safeExtract(response.text));
      await db.insert(llmCalls).values({
        userId: opts.userId,
        runId: opts.runId ?? null,
        step: opts.prompt.id,
        model: response.model,
        promptVersion: opts.prompt.version,
        inputTokens: response.inputTokens,
        outputTokens: response.outputTokens,
        webSearches: response.webSearches,
        costUsd: cost,
        ok: parsed.success,
        error: parsed.success ? null : parsed.error.message.slice(0, 2000),
      });
      if (parsed.success) return { data: parsed.data, response, costUsd: total };
      lastError = parsed.error.message;
    } catch (e) {
      lastError = (e as Error).message;
      if (!response) {
        await db.insert(llmCalls).values({
          userId: opts.userId,
          runId: opts.runId ?? null,
          step: opts.prompt.id,
          model,
          promptVersion: opts.prompt.version,
          ok: false,
          error: lastError.slice(0, 2000),
        });
        throw new LlmStepError(opts.prompt.id, lastError);
      }
    }
    user = `${base}\n\nYour previous reply could not be used: ${lastError.slice(0, 800)}\nReply again with only the JSON object described above.`;
  }
  throw new LlmStepError(opts.prompt.id, `invalid response after retry: ${lastError.slice(0, 500)}`);
}

function safeExtract(text: string): unknown {
  try {
    return extractJson(text);
  } catch {
    return undefined;
  }
}

/** Wraps input data for a prompt. Fixtures read it back with readInput(). */
export function inputBlock(data: unknown) {
  return `<input>\n${JSON.stringify(data, null, 1)}\n</input>`;
}

export function readInput<T = Record<string, unknown>>(user: string): T {
  const m = user.match(/<input>\n([\s\S]*?)\n<\/input>/);
  if (!m) throw new Error("No <input> block");
  return JSON.parse(m[1]!) as T;
}

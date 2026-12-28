/**
 * The only module that talks to a model provider (Anthropic or OpenRouter). Every LLM step:
 * - renders a versioned prompt from /prompts,
 * - returns JSON validated against a Zod schema (one retry on invalid output),
 * - records tokens, cost and prompt version in llm_calls.
 */
import Anthropic from "@anthropic-ai/sdk";
import { and, eq } from "drizzle-orm";
import type { z } from "zod";
import type { Db } from "@/db";
import { llmCalls } from "@/db/schema";
import { pdfPages } from "./pdf";
import { ceilingUsd, costUsd } from "./pricing";
import type { LlmDocument, LlmRequest, LlmResponse, LlmTransport, ModelTier, Prompt, Provider } from "./types";
import { BilledError, liveTransport } from "./anthropic";
import { OCR_ENGINE, openRouterTransport, pdfEngine } from "./openrouter";

export type * from "./types";

const g = globalThis as unknown as { __llm?: LlmTransport };

export function setTransport(t: LlmTransport | undefined) {
  g.__llm = t;
}

async function transport(provider: Provider): Promise<LlmTransport> {
  if (g.__llm) return g.__llm;
  // LIVE_MODEL=1 keeps sample Google, email lookup and mail but calls the real model (a demo with real drafts).
  if (process.env.USE_FIXTURES === "1" && process.env.LIVE_MODEL !== "1") {
    const { fixtureTransport } = await import("./fixture");
    return fixtureTransport;
  }
  return provider === "openrouter" ? openRouterTransport : liveTransport;
}

/** Defaults chosen from OpenRouter's model list on 14 Dec 2026 (see the PRD Decisions log). */
export const OPENROUTER_DEFAULTS = { strong: "deepseek/deepseek-v4.1-flash", fast: "qwen/qwen4-35b-a3b" } as const;

const envKey = (step: string) => step.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

/**
 * Provider and model for one pipeline step. LLM_PROVIDER picks the provider for every step;
 * LLM_PROVIDER_<STEP> and LLM_MODEL_<STEP> (for example LLM_MODEL_LEAD_RESEARCH) override one step.
 */
export function modelFor(tier: ModelTier, step = ""): { provider: Provider; model: string; fallbacks?: string[] } {
  const env = process.env;
  const p = (step && env[`LLM_PROVIDER_${envKey(step)}`]) || env.LLM_PROVIDER || "anthropic";
  const provider: Provider = p === "openrouter" ? "openrouter" : "anthropic";
  const override = step ? env[`LLM_MODEL_${envKey(step)}`] : undefined;
  if (override) return { provider, model: override };
  if (provider === "openrouter") {
    const model = tier === "haiku" ? (env.OPENROUTER_MODEL_FAST ?? OPENROUTER_DEFAULTS.fast) : (env.OPENROUTER_MODEL_STRONG ?? OPENROUTER_DEFAULTS.strong);
    // OPENROUTER_MODEL_FALLBACK answers when the strong model errors or is down. A per-step LLM_MODEL_<STEP> has none,
    // so eval arms always measure the model they name.
    const fallback = tier === "sonnet" ? env.OPENROUTER_MODEL_FALLBACK?.trim() : undefined;
    return fallback && fallback !== model ? { provider, model, fallbacks: [fallback] } : { provider, model };
  }
  return {
    provider,
    model: tier === "haiku" ? (env.ANTHROPIC_MODEL_HAIKU ?? "claude-haiku-5-5") : (env.ANTHROPIC_MODEL_SONNET ?? "claude-sonnet-5-5"),
  };
}

export class LlmStepError extends Error {
  constructor(
    public step: string,
    message: string,
    /** What the failed attempts cost. Callers that track spend must count it. */
    public costUsd = 0,
    options?: ErrorOptions,
  ) {
    super(`${step}: ${message}`, options);
  }
}

/** The step was not run, because its highest cost does not fit in the money left. */
export class LlmBudgetError extends LlmStepError {}

/** The request never left this machine, so nothing was billed. */
function neverSent(e: unknown) {
  const code = ((e as { cause?: { code?: string } })?.cause?.code ?? "") as string;
  return ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(code);
}
/** The connection broke after sending. The provider may have done, and billed, the work. */
const dropped = (e: unknown) => (e instanceof TypeError || e instanceof Anthropic.APIConnectionError) && !neverSent(e);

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
    webSearch?: LlmRequest["webSearch"];
    /** PDFs to read with the prompt. */
    documents?: LlmDocument[];
    quick?: LlmRequest["quick"];
    /** Give up after this long, retry included. */
    timeoutMs?: number;
    /** Money left for this step. No request is sent, first try or retry, whose highest cost is more than what is left. */
    budgetUsd?: number;
  },
): Promise<StepResult<z.infer<S>>> {
  const { provider, model, fallbacks } = modelFor(opts.tier, opts.prompt.id);
  const t = await transport(provider);
  const pages = pdfPages(opts.documents);
  const signal = opts.timeoutMs ? AbortSignal.timeout(opts.timeoutMs) : undefined;
  let total = 0;
  let lastError = "";
  let fix = "";
  for (let attempt = 1; attempt <= 2; attempt++) {
    // Never send a request whose highest cost does not fit: use fewer searches, or stop.
    const left = opts.budgetUsd === undefined ? undefined : opts.budgetUsd - total;
    let webSearch = opts.webSearch;
    const render = () => opts.prompt.user(webSearch && hasSearchBudget(opts.vars) ? { ...opts.vars, searchBudget: webSearch.maxUses } : opts.vars) + fix;
    // Reserve for the dearest model that may answer, primary or fallback.
    const highest = () =>
      Math.max(
        ...[model, ...(fallbacks ?? [])].map((m) =>
          ceilingUsd(provider, m, {
            promptChars: opts.prompt.system.length + render().length,
            maxTokens: opts.maxTokens ?? 8000,
            searches: webSearch?.maxUses ?? 0,
            pdfPages: pages,
            ocr: provider === "openrouter" && pdfEngine() === OCR_ENGINE,
          }),
        ),
      );
    while (left !== undefined && webSearch && highest() > left && webSearch.maxUses > (webSearch.minUses ?? 1)) {
      webSearch = { ...webSearch, maxUses: webSearch.maxUses - 1 };
    }
    const reserved = highest();
    if (left !== undefined && reserved > left) {
      if (attempt > 1) break;
      throw new LlmBudgetError(opts.prompt.id, `not run: it could cost $${reserved.toFixed(2)} and $${Math.max(0, left).toFixed(2)} is left`);
    }
    // Written before the call, at its highest cost. If the process dies halfway, the spend is still on record.
    const [call] = await db
      .insert(llmCalls)
      .values({
        userId: opts.userId,
        runId: opts.runId ?? null,
        step: opts.prompt.id,
        model,
        promptVersion: opts.prompt.version,
        costUsd: reserved,
        ok: false,
        error: "No reply recorded; counted at its highest cost",
      })
      .returning({ id: llmCalls.id });
    const settle = (v: Partial<typeof llmCalls.$inferInsert>) =>
      db.update(llmCalls).set(v).where(and(eq(llmCalls.userId, opts.userId), eq(llmCalls.id, call!.id)));
    let response: LlmResponse;
    try {
      response = await t.complete({
        step: opts.prompt.id,
        model,
        ...(fallbacks ? { fallbackModels: fallbacks } : {}),
        system: opts.prompt.system,
        user: render(),
        maxTokens: opts.maxTokens ?? 8000,
        webSearch,
        ...(opts.documents?.length ? { documents: opts.documents } : {}),
        ...(signal ? { signal } : {}),
        ...(opts.quick ? { quick: true } : {}),
        budgetUsd: left,
      });
    } catch (e) {
      lastError = (e as Error).message;
      const late = !!signal?.aborted;
      const lost = late || dropped(e);
      const cost = e instanceof BilledError ? e.costUsd : lost ? reserved : 0;
      total += cost;
      await settle({ costUsd: cost, error: `${lastError}${lost ? " (counted at its highest cost)" : ""}`.slice(0, 2000) });
      if (lost && !late) continue;
      throw new LlmStepError(opts.prompt.id, lastError, total, { cause: e });
    }
    const cost = response.costUsd ?? costUsd(response.model, response.inputTokens, response.outputTokens, response.webSearches);
    total += cost;
    const parsed = opts.schema.safeParse(safeExtract(response.text));
    await settle({
      model: response.model,
      inputTokens: response.inputTokens,
      outputTokens: response.outputTokens,
      webSearches: response.webSearches,
      costUsd: cost,
      ok: parsed.success,
      error: parsed.success ? null : parsed.error.message.slice(0, 2000),
    });
    if (parsed.success) return { data: parsed.data, response, costUsd: total };
    lastError = `invalid response: ${parsed.error.message}`;
    fix = `\n\nYour previous reply could not be used: ${parsed.error.message.slice(0, 800)}\nReply again with only the JSON object described above.`;
  }
  throw new LlmStepError(opts.prompt.id, lastError.slice(0, 500), total);
}

const hasSearchBudget = (vars: unknown): vars is { searchBudget: number } => !!vars && typeof vars === "object" && "searchBudget" in vars;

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

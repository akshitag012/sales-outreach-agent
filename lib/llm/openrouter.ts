/**
 * OpenRouter adapter: OpenAI-compatible Chat Completions with open-weight models (plain fetch, no SDK).
 * Web search runs on OpenRouter's server tool (openrouter:web_search); the app itself fetches no web page.
 * OpenRouter reports the real cost of each request, search included, in usage.cost.
 */
import { BilledError } from "./anthropic";
import { pdfPages } from "./pdf";
import { ceilingUsd } from "./pricing";
import type { LlmRequest, LlmResponse, LlmTransport, SearchResult } from "./types";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

type Json = Record<string, unknown>;

/** Reads the words that are in the PDF. Free. Its old name was "pdf-text". */
const TEXT_ENGINE = "cloudflare-ai";
/** Reads pictures of text, at $2 per 1,000 pages. */
export const OCR_ENGINE = "mistral-ocr";
export const pdfEngine = () => process.env.OPENROUTER_PDF_ENGINE?.trim() || TEXT_ENGINE;

/** A scanned PDF that would cost more to read than the step may spend. */
export class LongScanError extends BilledError {
  constructor(
    public pages: number,
    costUsd: number,
  ) {
    super(`a scanned PDF of about ${pages} pages does not fit in the money left`, costUsd);
  }
}

/**
 * The words OpenRouter's file parser read, from the reply's file annotations. The text engine opens with a list of
 * facts about the file and a heading per page, which are there even when the pages are only pictures.
 */
export function parsedFileText(message: unknown): string | undefined {
  const notes = (message as { annotations?: unknown } | undefined)?.annotations;
  const files = Array.isArray(notes) ? (notes as Json[]).filter((a) => a?.type === "file") : [];
  if (!files.length) return undefined;
  return files
    .flatMap((a) => ((a.file as { content?: unknown } | undefined)?.content ?? []) as { type?: string; text?: string }[])
    .filter((p) => p.type === "text" && typeof p.text === "string" && !/^<\/?file\b[^>]*>$/.test(p.text.trim()))
    .map((p) => p.text!.replace(/^# [^\n]*\n## Metadata\n[\s\S]*?\n## Contents\b/, "").replace(/^### Page \d+$/gm, ""))
    .join("\n")
    .trim();
}
/** Fewer letters than this in a whole file is a page number or a stamp, so the pages are pictures. */
const ENOUGH_LETTERS = 40;
const isScan = (res: LlmResponse) => res.documentText !== undefined && (res.documentText.match(/[\p{L}\p{N}]/gu)?.length ?? 0) < ENOUGH_LETTERS;

/** Search results OpenRouter returns: url_citation annotations, plus any { url, title } result objects. */
export function collectSearchResults(body: unknown): SearchResult[] {
  const out = new Map<string, SearchResult>();
  const add = (url: unknown, title: unknown, date?: unknown, excerpt?: unknown) => {
    if (typeof url !== "string" || !/^https?:\/\//.test(url) || out.has(url)) return;
    out.set(url, {
      url,
      title: typeof title === "string" ? title : undefined,
      pageAge: typeof date === "string" ? date : undefined,
      ...(typeof excerpt === "string" && excerpt ? { excerpt } : {}),
    });
  };
  const walk = (v: unknown) => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const o = v as Json;
    if (o.type === "url_citation" && o.url_citation && typeof o.url_citation === "object") {
      const c = o.url_citation as Json;
      add(c.url, c.title, c.published_date ?? c.date, c.content);
    } else if (typeof o.url === "string" && ("title" in o || "snippet" in o || "content" in o)) {
      add(o.url, o.title, o.published_date ?? o.publishedDate ?? o.date ?? o.page_age, o.content ?? o.snippet);
    }
    for (const [k, child] of Object.entries(o)) {
      // The model's own text is not a search result.
      if (k === "content" && typeof child === "string") continue;
      walk(child);
    }
  };
  walk(body);
  return [...out.values()];
}

export const openRouterTransport: LlmTransport = {
  async complete(req: LlmRequest): Promise<LlmResponse> {
    const engine = pdfEngine();
    const first = await send(req, engine);
    if (!req.documents?.length || engine === OCR_ENGINE || !isScan(first)) return first;
    // The pages are pictures. Read them once more with the paid engine, if the money left covers it.
    const spent = first.costUsd ?? 0;
    const pages = pdfPages(req.documents);
    const next = Math.max(
      ...[req.model, ...(req.fallbackModels ?? [])].map((m) =>
        ceilingUsd("openrouter", m, { promptChars: req.system.length + req.user.length, maxTokens: req.maxTokens, searches: 0, pdfPages: pages, ocr: true }),
      ),
    );
    if (req.budgetUsd !== undefined && spent + next > req.budgetUsd) throw new LongScanError(pages, spent);
    let second: LlmResponse;
    try {
      second = await send(req, OCR_ENGINE);
    } catch (e) {
      // A connection that broke halfway may have been billed.
      const cost = e instanceof BilledError ? e.costUsd : e instanceof TypeError || req.signal?.aborted ? next : 0;
      throw new BilledError((e as Error).message, spent + cost);
    }
    return {
      ...second,
      inputTokens: first.inputTokens + second.inputTokens,
      outputTokens: first.outputTokens + second.outputTokens,
      ...(second.costUsd === undefined ? {} : { costUsd: spent + second.costUsd }),
    };
  },
};

async function send(req: LlmRequest, engine: string): Promise<LlmResponse> {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error("OPENROUTER_API_KEY is not set");
  const body: Json = {
    // With fallbacks, OpenRouter tries each model in order and bills only the one that answers.
    ...(req.fallbackModels?.length ? { models: [req.model, ...req.fallbackModels] } : { model: req.model }),
    max_tokens: req.maxTokens,
    messages: [
      { role: "system", content: req.system },
      {
        role: "user",
        content: req.documents?.length
          ? [
              ...req.documents.map((d) => ({ type: "file", file: { filename: d.name, file_data: `data:${d.mediaType};base64,${Buffer.from(d.data).toString("base64")}` } })),
              { type: "text", text: req.user },
            ]
          : req.user,
      },
    ],
    ...(req.documents?.length ? { plugins: [{ id: "file-parser", pdf: { engine } }] } : {}),
    usage: { include: true },
    // Reasoning models spend max_tokens on thinking first. Steps that only read and sort data
    // need little of it, and on 22 Dec 2026 client discovery used all 8,000 tokens thinking and returned nothing.
    ...(req.webSearch ? {} : { reasoning: { effort: req.quick ? "none" : (process.env.OPENROUTER_REASONING_EFFORT ?? "low") } }),
  };
  if (req.webSearch) {
    const { maxUses, allowedDomains, maxResults = 5 } = req.webSearch;
    body.tools = [
      {
        type: "openrouter:web_search",
        parameters: {
          // Exa indexes LinkedIn profiles by person. On 17 Dec 2026 the default engine found 3 of 10 leads' profiles.
          engine: allowedDomains ? (process.env.OPENROUTER_PEOPLE_ENGINE ?? "exa") : (process.env.OPENROUTER_SEARCH_ENGINE ?? "parallel"),
          max_results: maxResults,
          max_uses: maxUses,
          max_total_results: maxUses * maxResults,
          ...(allowedDomains ? { allowed_domains: allowedDomains, max_characters: 1200 } : {}),
        },
      },
    ];
    body.max_tool_calls = maxUses;
  }
  // A dropped connection may have been billed, so it is retried by runStep, which checks the budget first.
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", "X-Title": "Sales outreach agent" },
    body: JSON.stringify(body),
    signal: req.signal,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`OpenRouter ${res.status}: ${text.slice(0, 300)}`);
  const json = JSON.parse(text) as {
    model?: string;
    choices?: { message?: { content?: string | null; annotations?: unknown }; finish_reason?: string }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; server_tool_use_details?: { web_search_requests?: number } };
    error?: { message?: string };
  };
  if (json.error) throw new Error(`OpenRouter: ${json.error.message ?? "error"}`);
  const content = json.choices?.[0]?.message?.content ?? "";
  if (!content && json.choices?.[0]?.finish_reason === "length") {
    throw new BilledError(
      `the model used all ${req.maxTokens} tokens before answering`,
      typeof json.usage?.cost === "number" ? json.usage.cost : 0,
    );
  }
  return {
    text: typeof content === "string" ? content : "",
    model: json.model ?? req.model,
    inputTokens: json.usage?.prompt_tokens ?? 0,
    outputTokens: json.usage?.completion_tokens ?? 0,
    webSearches: json.usage?.server_tool_use_details?.web_search_requests ?? 0,
    searchResults: req.webSearch ? collectSearchResults(json.choices) : [],
    ...(req.documents?.length ? { documentText: parsedFileText(json.choices?.[0]?.message) } : {}),
    finishReason: json.choices?.[0]?.finish_reason,
    costUsd: typeof json.usage?.cost === "number" ? json.usage.cost : undefined,
  };
}

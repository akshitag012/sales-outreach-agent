import { deflateSync } from "node:zlib";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import * as s from "@/db/schema";

const claude = vi.hoisted(() => ({ requests: [] as Record<string, unknown>[] }));
vi.mock("@anthropic-ai/sdk", () => {
  class APIConnectionError extends Error {}
  return {
    default: class {
      static APIConnectionError = APIConnectionError;
      beta = {
        messages: {
          stream: (req: Record<string, unknown>) => {
            claude.requests.push(req);
            return { finalMessage: async () => ({ model: req.model, stop_reason: "end_turn", usage: { input_tokens: 9000, output_tokens: 50 }, content: [{ type: "text", text: '{"a": 1}' }] }) };
          },
        },
      };
    },
  };
});

import { LlmBudgetError, LlmStepError, runStep, setTransport } from "@/lib/llm";
import { liveTransport } from "@/lib/llm/anthropic";
import { LongScanError, openRouterTransport, parsedFileText } from "@/lib/llm/openrouter";
import { countPages, MAX_PDF_PAGES } from "@/lib/llm/pdf";
import { ceilingUsd } from "@/lib/llm/pricing";
import { createUser, testDb } from "../helpers";

const ENV = { ...process.env };
afterEach(() => {
  process.env = { ...ENV };
  vi.unstubAllGlobals();
  setTransport(undefined);
  claude.requests.length = 0;
});

const pdf = (pages: number) => new Uint8Array(Buffer.from(`%PDF-1.4\n1 0 obj <</Type /Pages /Count ${pages}>>\n${"2 0 obj <</Type /Page /Parent 1 0 R>>\n".repeat(pages)}`));
const doc = (pages = 2) => ({ name: "Proposal.pdf", mediaType: "application/pdf" as const, data: pdf(pages) });
const base = { step: "read_document", model: "qwen/qwen4-35b-a3b", system: "sys", user: "read it", maxTokens: 1000 };

/** What OpenRouter returns for a PDF: the answer, and what its file parser read. */
const reply = (text: string, cost: number) =>
  Response.json({
    model: base.model,
    choices: [{ finish_reason: "stop", message: { content: '{"a": 1}', annotations: [{ type: "file", file: { hash: "h", name: "Proposal.pdf", content: [{ type: "text", text: '<file name="Proposal.pdf">' }, { type: "text", text }, { type: "text", text: "</file>" }] } }] } }],
    usage: { prompt_tokens: 100, completion_tokens: 20, cost },
  });
const parsed = (words: string) => `# Proposal.pdf\n## Metadata\n- PDFFormatVersion=1.4\n- Title=A long title that is not on any page of the file\n\n\n## Contents\n### Page 1\n${words}\n### Page 2`;

describe("PDFs on OpenRouter", () => {
  const stub = (...replies: Response[]) => {
    process.env.OPENROUTER_API_KEY = "test-key";
    const bodies: { plugins?: unknown; messages: { role: string; content: unknown }[]; reasoning?: unknown }[] = [];
    vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
      bodies.push(JSON.parse(init.body as string));
      return replies.shift()!;
    });
    return bodies;
  };

  it("sends the file as a data URL with the free text engine, and returns the words it read", async () => {
    const bodies = stub(reply(parsed("Prepared for Hotel Aster by Halden Learning on 4 November 2026"), 0.001));
    const res = await openRouterTransport.complete({ ...base, documents: [doc()], quick: true });
    expect(bodies).toHaveLength(1);
    expect(bodies[0]!.plugins).toEqual([{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }]);
    expect(bodies[0]!.reasoning).toEqual({ effort: "none" });
    expect(bodies[0]!.messages[1]!.content).toEqual([
      { type: "file", file: { filename: "Proposal.pdf", file_data: `data:application/pdf;base64,${Buffer.from(pdf(2)).toString("base64")}` } },
      { type: "text", text: "read it" },
    ]);
    expect(res).toMatchObject({ documentText: "Prepared for Hotel Aster by Halden Learning on 4 November 2026", costUsd: 0.001 });
  });

  it("reads a scan once more with the paid engine, and adds up both costs", async () => {
    const bodies = stub(reply(parsed(""), 0.001), reply("Prepared for Hotel Aster by Halden Learning on 4 November 2026", 0.005));
    const res = await openRouterTransport.complete({ ...base, documents: [doc()], budgetUsd: 0.1 });
    expect(bodies.map((b) => b.plugins)).toEqual([[{ id: "file-parser", pdf: { engine: "cloudflare-ai" } }], [{ id: "file-parser", pdf: { engine: "mistral-ocr" } }]]);
    expect(res.costUsd).toBeCloseTo(0.006, 6);
    expect(res.inputTokens).toBe(200);
    expect(res.documentText).toContain("Hotel Aster");
  });

  it("does not start the paid engine when a long scan would pass the money left", async () => {
    const bodies = stub(reply(parsed(""), 0.001));
    const err = await openRouterTransport.complete({ ...base, documents: [doc(80)], budgetUsd: 0.1 }).catch((e) => e);
    expect(err).toBeInstanceOf(LongScanError);
    expect(err).toMatchObject({ pages: 80, costUsd: 0.001 });
    expect(bodies).toHaveLength(1);
  });

  it("counts the first try when the second fails, uses the engine from the environment, and sends no plugin without a PDF", async () => {
    stub(reply(parsed(""), 0.001), new Response("down", { status: 503 }));
    await expect(openRouterTransport.complete({ ...base, documents: [doc()] })).rejects.toMatchObject({ costUsd: 0.001 });
    process.env.OPENROUTER_PDF_ENGINE = "mistral-ocr";
    const bodies = stub(reply("", 0.004), reply("", 0.001));
    await openRouterTransport.complete({ ...base, documents: [doc()] });
    await openRouterTransport.complete(base);
    expect(bodies.map((b) => b.plugins)).toEqual([[{ id: "file-parser", pdf: { engine: "mistral-ocr" } }], undefined]);
    expect(bodies[1]!.messages[1]!.content).toBe("read it");
    expect(parsedFileText({ content: "x" })).toBeUndefined();
  });
});

describe("PDFs on Anthropic", () => {
  it("sends a base64 document block before the text", async () => {
    const res = await liveTransport.complete({ ...base, model: "claude-haiku-5-5", documents: [doc()] });
    expect(res.text).toBe('{"a": 1}');
    expect((claude.requests[0] as { messages: unknown }).messages).toEqual([
      {
        role: "user",
        content: [
          { type: "document", title: "Proposal.pdf", source: { type: "base64", media_type: "application/pdf", data: Buffer.from(pdf(2)).toString("base64") } },
          { type: "text", text: "read it" },
        ],
      },
    ]);
    await liveTransport.complete({ ...base, model: "claude-haiku-5-5" });
    expect((claude.requests[1] as { messages: unknown }).messages).toEqual([{ role: "user", content: "read it" }]);
  });
});

describe("What a PDF may cost", () => {
  it("counts pages, also when they are in compressed object streams", () => {
    expect(countPages(pdf(3))).toBe(3);
    const objects = deflateSync(Buffer.from("<</Type/Page/Parent 1 0 R>> <</Type /Page>> <</Type/Pages/Count 2>>"));
    const packed = Buffer.concat([Buffer.from(`%PDF-1.7\n5 0 obj <</Type /ObjStm /N 3 /Filter /FlateDecode /Length ${objects.length}>> stream\r\n`), objects, Buffer.from("\nendstream endobj")]);
    expect(countPages(new Uint8Array(packed))).toBe(2);
    expect(countPages(new Uint8Array(Buffer.from("%PDF-1.7 nothing to count")))).toBeNull();
  });

  it("adds the pages to the ceiling, and the paid engine's price when it is used", () => {
    const o = { promptChars: 3000, maxTokens: 1000, searches: 0 };
    const page = (provider: "anthropic" | "openrouter", model: string) => ceilingUsd(provider, model, { ...o, pdfPages: 10 }) - ceilingUsd(provider, model, o);
    expect(page("anthropic", "claude-haiku-5-5")).toBeCloseTo((46_000 * 0.1) / 1e6, 8);
    expect(page("openrouter", "qwen/qwen4-35b-a3b")).toBeCloseTo((30_000 * 0.02) / 1e6, 8);
    expect(ceilingUsd("openrouter", "qwen/qwen4-35b-a3b", { ...o, pdfPages: 10, ocr: true }) - ceilingUsd("openrouter", "qwen/qwen4-35b-a3b", { ...o, pdfPages: 10 })).toBeCloseTo(0.02, 8);
  });

  it("does not run a step whose PDF could cost more than is left, and passes the file on when it fits", async () => {
    const db = await testDb();
    const u = await createUser(db, "pdf@halden.test");
    process.env.LLM_PROVIDER = "anthropic";
    process.env.ANTHROPIC_MODEL_HAIKU = "claude-haiku-5-5";
    const seen: unknown[] = [];
    setTransport({
      complete: async (req) => {
        seen.push(req.documents?.[0]?.name);
        return { text: '{"a": 1}', model: req.model, inputTokens: 1, outputTokens: 1, webSearches: 0, searchResults: [] };
      },
    });
    const step = { userId: u.id, prompt: { id: "read_document", version: "1", system: "s", user: () => "u" }, vars: {}, schema: z.object({ a: z.number() }), tier: "haiku" as const, maxTokens: 100 };
    // 100 pages at 4,600 tokens are $0.046 on Haiku.
    await expect(runStep(db, { ...step, documents: [doc(MAX_PDF_PAGES)], budgetUsd: 0.04 })).rejects.toBeInstanceOf(LlmBudgetError);
    await runStep(db, { ...step, documents: [doc(MAX_PDF_PAGES)], budgetUsd: 0.05 });
    expect(seen).toEqual(["Proposal.pdf"]);
  });

  it("gives up after the time limit, counts the request at its highest cost and does not send it again", async () => {
    const db = await testDb();
    const u = await createUser(db, "slow@halden.test");
    let sent = 0;
    setTransport({
      complete: (req) =>
        new Promise((_, reject) => {
          sent++;
          req.signal!.addEventListener("abort", () => reject(req.signal!.reason));
        }),
    });
    const step = { userId: u.id, prompt: { id: "read_document", version: "1", system: "s", user: () => "u" }, vars: {}, schema: z.object({ a: z.number() }), tier: "haiku" as const, timeoutMs: 30 };
    await expect(runStep(db, step)).rejects.toBeInstanceOf(LlmStepError);
    expect(sent).toBe(1);
    const [call] = await db.select().from(s.llmCalls).where(eq(s.llmCalls.userId, u.id));
    expect(call!.ok).toBe(false);
    expect(call!.costUsd).toBeGreaterThan(0);
  });
});

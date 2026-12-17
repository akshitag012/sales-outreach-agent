/** Local review page on 127.0.0.1 only. It is a separate process, not part of the deployed app. */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { z } from "zod";
import { results, reviewsCsv, summaryCsv, tables } from "./metrics";
import { PAGE } from "./review-html";
import { ReviewClosedError, blindGroups, isUnblinded, loadReviews, saveReview, unblind } from "./review";
import { loadRun } from "./store";

const MAX_BODY = 64 * 1024;

async function body(req: IncomingMessage): Promise<unknown> {
  let text = "";
  for await (const chunk of req) {
    text += chunk;
    if (text.length > MAX_BODY) throw new Error("Too large");
  }
  return JSON.parse(text || "{}");
}

export function createReviewServer(dir: string) {
  const run = loadRun(dir);
  const groups = blindGroups(run);
  const total = groups.reduce((n, g) => n + g.items.length, 0);

  const send = (res: ServerResponse, status: number, type: string, text: string, extra: Record<string, string> = {}) => {
    res.writeHead(status, {
      "Content-Type": `${type}; charset=utf-8`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'",
      ...extra,
    });
    res.end(text);
  };
  const json = (res: ServerResponse, status: number, data: unknown) => send(res, status, "application/json", JSON.stringify(data));

  const progress = () => {
    const reviews = loadReviews(dir);
    return { total, reviewed: new Set(reviews.map((r) => r.itemId)).size, reviewers: new Set(reviews.map((r) => r.reviewer.toLowerCase())).size };
  };

  return createServer(async (req, res) => {
    try {
      // Other websites must not reach this server through the reviewer's browser.
      const host = req.headers.host ?? "";
      if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return json(res, 403, { error: "Open this page on localhost" });
      if (req.method === "POST") {
        if (req.headers.origin !== `http://${host}`) return json(res, 403, { error: "Wrong origin" });
        if (!req.headers["content-type"]?.startsWith("application/json")) return json(res, 415, { error: "Send JSON" });
      }
      const url = new URL(req.url ?? "/", `http://${host}`);
      const route = `${req.method} ${url.pathname}`;

      if (route === "GET /") return send(res, 200, "text/html", PAGE);
      if (route === "GET /api/items") {
        // Only this reviewer's own reviews, so reviewers do not influence each other.
        const who = (url.searchParams.get("reviewer") ?? "").trim().toLowerCase();
        const mine = who ? loadReviews(dir).filter((r) => r.reviewer.toLowerCase() === who) : [];
        return json(res, 200, { mock: run.manifest.mode === "mock", closed: isUnblinded(dir), groups, reviews: mine });
      }
      if (route === "POST /api/reviews") return json(res, 200, saveReview(run, await body(req)));
      if (route === "GET /api/results") {
        if (!isUnblinded(dir)) return json(res, 200, { unblinded: false, progress: progress() });
        return json(res, 200, { unblinded: true, mock: run.manifest.mode === "mock", status: run.manifest.status, progress: progress(), tables: tables(results(run, loadReviews(dir)), true) });
      }
      if (route === "POST /api/unblind") {
        z.object({ confirm: z.literal(true) }).parse(await body(req));
        unblind(dir);
        return json(res, 200, { ok: true });
      }
      if (route === "GET /summary.csv" || route === "GET /reviews.csv") {
        if (!isUnblinded(dir)) return json(res, 403, { error: "Reveal the models first" });
        const name = url.pathname.slice(1);
        const text = name === "summary.csv" ? summaryCsv(results(run, loadReviews(dir))) : reviewsCsv(run, loadReviews(dir));
        return send(res, 200, "text/csv", text, { "Content-Disposition": `attachment; filename="${name}"` });
      }
      return json(res, 404, { error: "Not found" });
    } catch (e) {
      if (e instanceof ReviewClosedError) return json(res, 409, { error: e.message });
      return json(res, 400, { error: e instanceof z.ZodError ? "Fill in every score before saving." : (e as Error).message });
    }
  });
}

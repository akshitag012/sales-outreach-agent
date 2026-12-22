/**
 * Compares evals/models.json with OpenRouter's public model list. Free: one request, no key, no model call.
 *
 *   pnpm tsx scripts/eval/check-models.ts
 */
import path from "node:path";
import { textTable } from "./metrics";
import { loadModels } from "./models";

type Listed = { id: string; pricing: { prompt: string; completion: string }; supported_parameters?: string[] };

async function main() {
  const res = await fetch("https://openrouter.ai/api/v1/models", { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`OpenRouter answered HTTP ${res.status}`);
  const byId = new Map(((await res.json()) as { data: Listed[] }).data.map((m) => [m.id, m]));
  const config = loadModels(path.join("evals", "models.json"));
  const rows = Object.entries(config.models).map(([name, m]) => {
    if (m.provider !== "openrouter") return [name, m.model, "not checked (Anthropic)", "-", "-", `${m.price.input} / ${m.price.output}`, "-"];
    const l = byId.get(m.model);
    if (!l) return [name, m.model, "NOT LISTED", "-", "-", `${m.price.input} / ${m.price.output}`, "-"];
    const per = (s: string) => Number((Number(s) * 1e6).toFixed(4));
    const now = [per(l.pricing.prompt), per(l.pricing.completion)] as const;
    const same = now[0] === m.price.input && now[1] === m.price.output;
    const has = (p: string) => (l.supported_parameters?.includes(p) ? "yes" : "NO");
    return [name, m.model, "listed", has("tools"), has("response_format"), `${m.price.input} / ${m.price.output}`, same ? "same" : `${now[0]} / ${now[1]}`];
  });
  console.log(textTable(["name", "slug", "status", "tools", "json", "price in file", "price now"], rows));
}
main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});

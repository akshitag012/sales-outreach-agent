/**
 * Which models compete, and what they cost. An "arm" is one full pipeline setup. Arms are turned into the app's own
 * LLM_PROVIDER_<STEP> and LLM_MODEL_<STEP> settings and resolved by the app's modelFor(), so a winning arm can be
 * pasted into .env.local as is.
 */
import { readFileSync } from "node:fs";
import { z } from "zod";
import { modelFor } from "@/lib/llm";
import type { ModelTier, Provider } from "@/lib/llm/types";

const PriceSchema = z.object({
  input: z.number().min(0),
  output: z.number().min(0),
  search: z.number().min(0),
  /** Some models charge more for the whole request once the prompt passes a size. */
  longPrompt: z.object({ above: z.number(), input: z.number(), output: z.number() }).optional(),
});
export type Price = z.infer<typeof PriceSchema>;

const ModelSchema = z.object({ provider: z.enum(["anthropic", "openrouter"]), model: z.string().min(1), webSearch: z.boolean(), price: PriceSchema }).strict();
const name = z.string().regex(/^[a-z0-9.-]+$/);
export const ModelsConfigSchema = z
  .object({
    version: z.literal(1),
    checkedOn: z.string(),
    notes: z.string().optional(),
    models: z.record(name, ModelSchema),
    /** The same checker for every arm, so drafts face the same bar. */
    qualityCheck: name,
    mixes: z.record(name, z.object({ research: name, profile: name, draft: name, quality: name.optional() }).strict()).default({}),
  })
  .strict();
export type ModelsConfig = z.infer<typeof ModelsConfigSchema>;

export const loadModels = (file: string) => ModelsConfigSchema.parse(JSON.parse(readFileSync(file, "utf8")));

export const ROLES = ["research", "profile", "draft", "quality"] as const;
export type Role = (typeof ROLES)[number];
export const STEPS = {
  lead_research: { role: "research", tier: "sonnet" },
  linkedin_lookup: { role: "profile", tier: "sonnet" },
  person_profile: { role: "profile", tier: "sonnet" },
  draft_writer: { role: "draft", tier: "sonnet" },
  follow_up_writer: { role: "draft", tier: "sonnet" },
  quality_check: { role: "quality", tier: "haiku" },
} as const satisfies Record<string, { role: Role; tier: ModelTier }>;
export type Step = keyof typeof STEPS;

export type StepModel = { provider: Provider; model: string; price: Price; priceKnown: boolean; webSearch: boolean };
export type Arm = { id: string; env: Record<string, string>; steps: Record<Step, StepModel> };

/** The built-in arm that runs whatever the app is configured to use in the current environment. */
export const APP_DEFAULT = "app-default";
/** Used when a model has no price in the config: the app's own fallback is Sonnet's price, so estimates err high. */
const UNKNOWN_PRICE: Price = { input: 2, output: 10, search: 0.01 };

function withEnv<T>(env: Record<string, string>, f: () => T): T {
  const before = Object.keys(env).map((k) => [k, process.env[k]] as const);
  Object.assign(process.env, env);
  try {
    return f();
  } finally {
    for (const [k, v] of before) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

export function resolveArm(id: string, config: ModelsConfig, opts: { qualityCheck?: string } = {}): Arm {
  const entry = (key: string) => {
    const m = config.models[key];
    if (!m) throw new Error(`Unknown model "${key}". Add it to the models file. Known: ${[...Object.keys(config.models), ...Object.keys(config.mixes), APP_DEFAULT].join(", ")}`);
    return m;
  };
  const env: Record<string, string> = {};
  if (id !== APP_DEFAULT) {
    const mix = config.mixes[id];
    const shared = opts.qualityCheck ?? config.qualityCheck;
    const roles: Record<Role, string> = mix ? { ...mix, quality: opts.qualityCheck ?? mix.quality ?? shared } : { research: id, profile: id, draft: id, quality: shared };
    for (const [step, { role }] of Object.entries(STEPS)) {
      const m = entry(roles[role]);
      env[`LLM_PROVIDER_${step.toUpperCase()}`] = m.provider;
      env[`LLM_MODEL_${step.toUpperCase()}`] = m.model;
    }
  }
  const steps = withEnv(env, () =>
    Object.fromEntries(
      Object.entries(STEPS).map(([step, { tier }]) => {
        const r = modelFor(tier, step);
        const known = Object.values(config.models).find((m) => m.provider === r.provider && m.model === r.model);
        return [step, { ...r, price: known?.price ?? UNKNOWN_PRICE, priceKnown: !!known, webSearch: known?.webSearch ?? true }];
      }),
    ),
  ) as Record<Step, StepModel>;
  for (const s of ["lead_research", "linkedin_lookup", "person_profile"] as const) {
    if (!steps[s].webSearch) throw new Error(`${steps[s].model} is marked webSearch: false, so it cannot run ${s}`);
  }
  return { id, env, steps };
}

export function priceOf(p: Price, input: number, output: number, searches: number) {
  const tier = p.longPrompt && input > p.longPrompt.above ? p.longPrompt : p;
  return (input * tier.input + output * tier.output) / 1_000_000 + searches * p.search;
}

/**
 * Token use per call. "typical" comes from the app's own live runs on 14 Dec 2026 (Sonnet research about USD 0.21 to 0.33,
 * profiles USD 0.09 to 0.17, drafts USD 0.005). "high" is what the spend cap sets aside before a call starts.
 */
export const USAGE: Record<Step, { typical: [number, number, number]; high: [number, number, number] }> = {
  lead_research: { typical: [90_000, 4_000, 7], high: [200_000, 6_000, 10] },
  linkedin_lookup: { typical: [6_000, 400, 1], high: [25_000, 2_000, 2] },
  person_profile: { typical: [45_000, 1_500, 5], high: [120_000, 2_000, 6] },
  draft_writer: { typical: [1_800, 400, 0], high: [6_000, 2_000, 0] },
  follow_up_writer: { typical: [1_800, 400, 0], high: [6_000, 2_000, 0] },
  quality_check: { typical: [1_200, 400, 0], high: [4_000, 1_000, 0] },
};
export const typicalCost = (arm: Arm, step: Step) => priceOf(arm.steps[step].price, ...USAGE[step].typical);
export const highCost = (arm: Arm, step: Step) => priceOf(arm.steps[step].price, ...USAGE[step].high);

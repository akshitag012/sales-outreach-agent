/**
 * Sits where the app's model transport sits. For every call it picks the arm's model, checks the spend cap,
 * applies the timeout, and records tokens, cost and latency. The app's services run unchanged on top of it.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { LlmRequest, LlmResponse, LlmTransport, Provider } from "@/lib/llm/types";
import { highCost, priceOf, type Arm, type Step } from "./models";
import type { CallRecord, Trace, Track } from "./store";

export type Scope = { arm: Arm; itemId: string; track: Track; unit: string; calls: CallRecord[]; traces: Trace[] };
export const scope = new AsyncLocalStorage<Scope>();

export class BudgetError extends Error {}
export class TimeoutError extends Error {}

/**
 * A call starts only if money spent, money set aside for calls in flight and this call's high estimate fit the cap.
 * A single call dearer than its estimate can still pass it. A failed call with no usage report keeps its full
 * reservation, since it may have been billed.
 */
export class Budget {
  private used = 0;
  private usedByArm = new Map<string, number>();
  readonly stoppedArms = new Set<string>();
  stopAll: string | null = null;
  constructor(
    readonly maxUsd: number,
    readonly maxUsdPerArm: number,
  ) {}
  get committedUsd() {
    return this.used;
  }
  armUsd(id: string) {
    return this.usedByArm.get(id) ?? 0;
  }
  private add(arm: string, usd: number) {
    this.used += usd;
    this.usedByArm.set(arm, this.armUsd(arm) + usd);
  }
  reserve(arm: string, usd: number) {
    const why =
      this.stopAll ??
      (this.used + usd > this.maxUsd
        ? `the next call could pass the total cap of $${this.maxUsd}`
        : this.armUsd(arm) + usd > this.maxUsdPerArm
          ? `the next call could pass the per-model cap of $${this.maxUsdPerArm}`
          : null);
    if (why) {
      this.stoppedArms.add(arm);
      throw new BudgetError(`Not sent: ${why}`);
    }
    this.add(arm, usd);
  }
  settle(arm: string, reserved: number, actual: number) {
    this.add(arm, actual - reserved);
  }
}

export function benchTransport(o: { transportFor: (p: Provider) => LlmTransport; budget: Budget; timeoutMs: number; mode: "mock" | "live" }): LlmTransport {
  /** Dearest call seen so far per model and step, so one that costs more than estimated can pass the cap only once. */
  const dearest = new Map<string, number>();
  return {
    async complete(req: LlmRequest): Promise<LlmResponse> {
      const s = scope.getStore();
      if (!s) throw new Error("Bench transport called outside an eval cell");
      const step = req.step as Step;
      const target = s.arm.steps[step];
      if (!target) throw new Error(`The bench does not know the step ${req.step}`);
      const rec: CallRecord = {
        armId: s.arm.id,
        itemId: s.itemId,
        track: s.track,
        unit: s.unit,
        step,
        channel: req.user.match(/"channel": "(email|linkedin)"/)?.[1] ?? null,
        provider: target.provider,
        model: target.model,
        servedModel: null,
        promptVersion: null,
        startedAt: new Date().toISOString(),
        latencyMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        webSearches: 0,
        costUsd: null,
        costSource: "unknown",
        status: "ok",
        isRetry: false,
        finishReason: null,
        error: null,
      };
      s.calls.push(rec);
      const seenKey = `${s.arm.id}|${step}`;
      const reserved = Math.max(highCost(s.arm, step), dearest.get(seenKey) ?? 0);
      try {
        o.budget.reserve(s.arm.id, reserved);
      } catch (e) {
        Object.assign(rec, { status: "budget_refused", costUsd: 0, error: (e as Error).message });
        throw e;
      }
      const t0 = performance.now();
      const ctrl = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            reject(new TimeoutError(`No reply within ${o.timeoutMs / 1000}s`));
            ctrl.abort();
          }, o.timeoutMs);
        });
        const res = await Promise.race([o.transportFor(target.provider).complete({ ...req, model: target.model, signal: ctrl.signal }), timeout]);
        rec.latencyMs = Math.round(performance.now() - t0);
        const reported = o.mode === "live" ? res.costUsd : undefined;
        const cost = reported ?? priceOf(target.price, res.inputTokens, res.outputTokens, res.webSearches);
        o.budget.settle(s.arm.id, reserved, cost);
        dearest.set(seenKey, Math.max(cost, dearest.get(seenKey) ?? 0));
        Object.assign(rec, {
          servedModel: res.model,
          inputTokens: res.inputTokens,
          outputTokens: res.outputTokens,
          webSearches: res.webSearches,
          costUsd: cost,
          costSource: o.mode === "mock" ? "mock" : reported !== undefined ? "provider" : "list_price",
          finishReason: res.finishReason ?? null,
        });
        s.traces.push({ armId: s.arm.id, itemId: s.itemId, unit: s.unit, step, text: res.text, searchResults: res.searchResults.map(({ url, title }) => ({ url, title })) });
        return { ...res, costUsd: cost };
      } catch (e) {
        rec.latencyMs = Math.round(performance.now() - t0);
        rec.status = e instanceof TimeoutError ? "timeout" : "error";
        rec.error = (e as Error).message.slice(0, 500);
        throw e;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

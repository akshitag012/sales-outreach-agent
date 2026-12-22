"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { SetupStep } from "@/lib/services/setup";

type Step = SetupStep & { path: string };

/**
 * Shown on each setup screen until setup is finished: which step this is, why it matters,
 * and one button to the next task. Steps are on their own pages, so the bar finds its step by path.
 */
export function SetupBar({ steps }: { steps: Step[] }) {
  const pathname = usePathname();
  if (steps.every((s) => s.done)) return null;
  const i = steps.findIndex((s) => s.path === pathname);
  if (i < 0) return null;
  const step = steps[i]!;
  const nextTodo = steps.find((s, n) => n > i && !s.done) ?? steps.find((s) => !s.done && s !== step);
  const doneCount = steps.filter((s) => s.done).length;
  return (
    <section className="mb-8 rounded-lg border border-zinc-200 bg-zinc-50 p-4" data-testid="setup-bar" aria-label="Setup progress">
      <div className="flex items-center gap-1" aria-hidden>
        {steps.map((s, n) => (
          <Link
            key={s.key}
            href={s.href}
            title={s.label}
            className={`h-1.5 flex-1 rounded-full ${s.done ? "bg-green-600" : n === i ? "bg-zinc-900" : "bg-zinc-300"}`}
          />
        ))}
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <div className="flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500" data-testid="setup-step-count">
            Setup step {i + 1} of {steps.length} · {doneCount} done
          </p>
          <p className="mt-1 font-medium text-zinc-900">
            {step.done ? "✓ " : ""}
            {step.label}
          </p>
          <p className="text-sm text-zinc-600">{step.done ? "Done." : step.why}</p>
        </div>
        {nextTodo &&
          (step.done ? (
            <Link
              href={nextTodo.href}
              className="rounded-md bg-zinc-900 px-4 py-2 text-sm font-medium text-white hover:bg-zinc-700"
              data-testid="setup-next"
            >
              Next: {nextTodo.label} →
            </Link>
          ) : (
            <Link href={nextTodo.href} className="text-sm text-zinc-500 underline" data-testid="setup-skip">
              Skip for now
            </Link>
          ))}
      </div>
    </section>
  );
}

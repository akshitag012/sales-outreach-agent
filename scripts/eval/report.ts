/**
 * Prints a run's results. Cost, speed and errors are always shown; human scores by model only with --unblind,
 * which also closes the run to new reviews.
 *
 *   pnpm tsx scripts/eval/report.ts <run-id|latest> [--unblind]
 */
import { writeFileSync } from "node:fs";
import path from "node:path";
import { results, reviewsCsv, summaryCsv, tables, textTable } from "./metrics";
import { blindGroups, isUnblinded, loadReviews, unblind } from "./review";
import { findRun, loadRun } from "./store";

const args = process.argv.slice(2);
try {
  const dir = findRun(path.join("evals", "runs"), args.find((a) => !a.startsWith("--")) ?? "latest");
  const run = loadRun(dir);
  const all = loadReviews(dir);
  const total = blindGroups(run).reduce((n, g) => n + g.items.length, 0);
  const done = new Set(all.map((r) => r.itemId)).size;
  if (args.includes("--unblind")) unblind(dir);
  const open = isUnblinded(dir);
  const rs = results(run, open ? all : null);
  console.log(`Run ${run.manifest.runId}: ${run.manifest.mode}, ${run.manifest.status}, set ${run.manifest.set.id} v${run.manifest.set.version}. ${done} of ${total} outputs reviewed.`);
  if (run.manifest.mode === "mock") console.log("Mock run: outputs, costs and times are made up and say nothing about the models.");
  for (const t of tables(rs, open)) console.log(`\n${t.title}\n${textTable(t.head, t.rows)}`);
  writeFileSync(path.join(dir, "summary.csv"), summaryCsv(rs));
  if (open) writeFileSync(path.join(dir, "reviews.csv"), reviewsCsv(run, all));
  console.log(`\nSaved ${path.join(dir, "summary.csv")}${open ? " and reviews.csv" : ". Add --unblind for scores by model (this closes the run to new reviews)."}`);
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

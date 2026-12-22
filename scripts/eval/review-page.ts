/**
 * Opens a run for blinded review on this computer.
 *
 *   pnpm tsx scripts/eval/review-page.ts <run-id|latest> [--port 3210]
 */
import path from "node:path";
import { parseArgs } from "node:util";
import { createReviewServer } from "./review-server";
import { findRun, loadRun } from "./store";

try {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { port: { type: "string", default: "3210" }, dir: { type: "string", default: path.join("evals", "runs") } } });
  const dir = findRun(values.dir!, positionals[0] ?? "latest");
  if (loadRun(dir).manifest.status === "running") console.log("Note: this run is marked as still running. Outputs added later will not show until you restart this page.");
  const server = createReviewServer(dir);
  server.on("error", (e) => {
    console.error(e.message);
    process.exit(1);
  });
  server.listen(Number(values.port), "127.0.0.1", () => console.log(`Review page: http://127.0.0.1:${values.port}\nPress Ctrl-C to stop.`));
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}

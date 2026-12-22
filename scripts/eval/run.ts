import type { Budget } from "./bench-transport";
import { UsageError, evalMain } from "./cli";

let budget: Budget | undefined;
process.on("SIGINT", () => {
  if (!budget || budget.stopAll) process.exit(130);
  budget.stopAll = "stopped by Ctrl-C";
  console.log("\nStopping after the calls in flight. Press Ctrl-C again to quit now (their cost would not be recorded).");
});

evalMain(process.argv.slice(2), { onBudget: (b) => (budget = b) })
  .then(() => process.exit(0))
  .catch((e: Error) => {
    console.error(e instanceof UsageError ? `${e.message}\n\nRun with --help for the options.` : e);
    process.exit(1);
  });

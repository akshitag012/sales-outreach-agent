/**
 * The Vercel build command. For the production site it checks the settings and applies the database migrations first,
 * and stops the deploy if either fails. Preview builds skip both, so they cannot change the production database.
 */
import { spawnSync } from "node:child_process";
import { productionProblems } from "@/lib/production-check";

function run(...args: string[]) {
  const res = spawnSync("pnpm", args, { stdio: "inherit" });
  if (res.status !== 0) process.exit(res.status ?? 1);
}

if (process.env.VERCEL_ENV === "production") {
  const problems = productionProblems(process.env);
  if (problems.length) {
    console.error(`This deployment is not ready for production:\n${problems.map((p) => `- ${p}`).join("\n")}\nSee docs/DEPLOY.md.`);
    process.exit(1);
  }
  run("db:migrate");
}
run("build");

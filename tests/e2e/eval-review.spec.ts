import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { createReviewServer } from "../../scripts/eval/review-server";

let root: string;
let server: Server;
let url: string;

test.beforeAll(() => {
  root = mkdtempSync(path.join(tmpdir(), "eval-review-"));
});
test.afterAll(() => {
  server?.close();
  rmSync(root, { recursive: true, force: true });
});

test("Model test bench: a mock run is reviewed blind, then the models are revealed", async ({ page }) => {
  const out = execFileSync(
    "pnpm",
    ["exec", "tsx", "scripts/eval/run.ts", "--models", "sonnet-5.5,kimi-k3.1-pro", "--items", "portea", "--max-leads", "1", "--max-draft-leads", "1", "--runs-dir", root],
    { encoding: "utf8", env: { ...process.env, ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "" } },
  );
  const dir = out.match(/Saved to (.+)/)![1]!;
  server = createReviewServer(dir);
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  await page.goto(url);
  await page.getByLabel("Your name").fill("Asha");
  await page.getByRole("button", { name: "Start" }).click();

  // Two models: one lead, one email and one LinkedIn message each.
  for (let i = 0; i < 6; i++) {
    await expect(page.locator("#progress")).toHaveText(`${i} of 6 reviewed by you`);
    expect(await page.content()).not.toMatch(/sonnet|kimi|moonshot|anthropic|openrouter/i);
    const lead = i < 2;
    if (i === 0) {
      // Nothing is saved until every score is given.
      await page.getByRole("button", { name: "Save and next" }).click();
      await expect(page.getByRole("alert")).toHaveText("Fill in every score before saving.");
    }
    if (lead) {
      await page.getByRole("group", { name: "Lead fit" }).getByText("4", { exact: true }).click();
      await page.getByRole("group", { name: "Do the sources" }).getByText("Yes", { exact: true }).click();
      await page.getByRole("group", { name: "Contact details" }).getByText("Name", { exact: true }).click();
    } else {
      for (const n of ["Accuracy", "Relevance", "Tone"]) await page.getByRole("group", { name: n }).getByText("5", { exact: true }).click();
    }
    await page.getByText(i === 0 ? "Reject" : "Accept", { exact: true }).click();
    await page.getByRole("button", { name: "Save and next" }).click();
  }
  await expect(page.getByText("You have reviewed everything")).toBeVisible();

  await page.getByRole("button", { name: "Results" }).click();
  await expect(page.getByText("6 of 6 outputs have at least one review")).toBeVisible();
  await expect(page.getByText("sonnet-5.5")).toHaveCount(0);
  await page.getByRole("button", { name: "Reveal models and close reviews" }).click();
  await expect(page.getByRole("heading", { name: "Drafts, human review" })).toBeVisible();
  await expect(page.getByText("sonnet-5.5").first()).toBeVisible();
  await expect(page.getByText("none accepted")).toHaveCount(1);

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByText("no longer takes reviews")).toBeVisible();
  await expect(page.getByRole("button", { name: "Save and next" })).toBeDisabled();
});

import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("M2: connect, discover clients, draft and save the ICP", async ({ page }) => {
  await signIn(page, "founder@acme.test");
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).first().click();
  await expect(page.getByText("What we never do")).toBeVisible();
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();

  // Connecting moves on to the next setup task, shown one per screen.
  await expect(page.getByTestId("setup-bar")).toBeVisible();
  if (!page.url().includes("/icp")) {
    await expect(page.getByTestId("setup-step-count")).toContainText("Setup step 2 of 7");
    await page.goto("/icp");
  }
  await expect(page.getByTestId("setup-step-count")).toContainText("Setup step 3 of 7");
  await page.getByTestId("discovery-focus").fill("Only the corporate wellness clients");
  await page.getByRole("button", { name: "Find my clients" }).click();
  const rows = page.getByTestId("client-list").locator("tr");
  await expect(rows.first()).toBeVisible({ timeout: 30_000 });
  expect(await rows.count()).toBeGreaterThanOrEqual(6);

  await page.getByRole("button", { name: /^Remove / }).first().click();
  await expect(page.getByText(/kept of/)).toContainText("7 kept of 8");

  await page.getByRole("button", { name: "Draft my ICP" }).click();
  await expect(page.getByText("Questions about the gaps")).toBeVisible({ timeout: 30_000 });
  await page.getByLabel("Which kinds of company enquired but never bought?").fill("Ad agencies");
  await page.getByRole("button", { name: "Update the draft with my answers" }).click();
  await expect(page.getByTestId("section-exclusions")).toContainText("Ad agencies", { timeout: 30_000 });

  // Every line shows evidence or Guess.
  const lines = page.getByTestId("icp-line");
  const n = await lines.count();
  expect(n).toBeGreaterThan(5);
  for (let i = 0; i < n; i++) {
    await expect(lines.nth(i)).toContainText(/Client: |Guess|Your answer|Added by you/);
  }

  await page.getByRole("button", { name: "Save ICP" }).click();
  await expect(page.getByText("ICP saved as version 1.")).toBeVisible();
  await expect(page.getByTestId("setup-next")).toContainText("Next:");
  await expect(page.getByTestId("discovery-focus")).toHaveCount(0);
  await page.getByRole("link", { name: "Home" }).click();
  await expect(page.getByTestId("setup-next-card")).toBeVisible();
  await expect(page.getByTestId("setup-steps")).toContainText("✓");
});

test("M2: an empty inbox shows the questionnaire", async ({ page }) => {
  await signIn(page, "empty@acme.test");
  await page.goto("/connect");
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();
  await page.goto("/icp");
  await page.getByRole("button", { name: "Find my clients" }).click();
  await expect(page.getByTestId("questionnaire")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("Tell us about your customers")).toBeVisible();

  await page.getByRole("button", { name: "Add line to Who we sell to" }).click();
  await page.getByLabel("Who we sell to line").fill("Private schools in Bengaluru");
  await page.getByRole("button", { name: "Save ICP" }).click();
  await expect(page.getByText("ICP saved as version 1.")).toBeVisible();
  await expect(page.getByText("Private schools in Bengaluru")).toBeVisible();
});

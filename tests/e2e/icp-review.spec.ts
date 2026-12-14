import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("ICP: one page summary, sample companies with thumbs up or down, what should change, highlighted redraft, new version", async ({ page }) => {
  await signIn(page, "icp-review@acme.test");
  await setUpIcp(page);

  // The saved ICP reads as one page, every line with evidence or Guess.
  const summary = page.getByTestId("icp-summary");
  await expect(summary).toBeVisible();
  await expect(page.getByText("Version 1", { exact: true })).toBeVisible();
  const lines = summary.getByTestId("icp-line");
  for (let i = 0; i < (await lines.count()); i++) {
    await expect(lines.nth(i)).toContainText(/Client: |Guess|Your answer|Added by you|Your feedback/);
  }

  // Five sample companies, each with a one line reason.
  await page.getByRole("button", { name: "Show 5 sample companies" }).click();
  const samples = page.getByTestId("sample-company");
  await expect(samples).toHaveCount(5, { timeout: 30_000 });
  await expect(samples.first()).toContainText(/\(Who we sell to/);
  const first = (await samples.first().locator("p").first().innerText()).split("\n")[0]!.replace(/\s+\S+\.test$/, "");
  const second = (await samples.nth(1).locator("p").first().innerText()).split("\n")[0]!.replace(/\s+\S+\.test$/, "");

  await page.getByRole("button", { name: `Not a fit: ${first}` }).click();
  await page.getByLabel(`Why, for ${first}`).fill("Logistics companies never buy from us");
  await page.getByRole("button", { name: `Good fit: ${second}` }).click();
  await expect(page.getByText("Uses your 2 ratings")).toBeVisible();

  await page.getByLabel("What should change?").fill("Only companies with offices in Bengaluru or Pune");
  await page.getByRole("button", { name: "Redraft ICP" }).click();

  // The redraft is a draft with the changes highlighted, and the feedback is the evidence.
  const banner = page.getByTestId("revision-summary");
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText("2 lines new or changed since version 1");
  await expect(page.getByText("Draft, not saved")).toBeVisible();
  const changed = summary.locator('[data-changed="true"]');
  await expect(changed).toHaveCount(2);
  await expect(changed.filter({ hasText: "Logistics companies never buy from us" })).toContainText("Your feedback");
  await expect(changed.filter({ hasText: "Only companies with offices in Bengaluru or Pune" })).toContainText("Changed");

  // Saving makes version 2; the highlights go with the draft.
  await page.getByRole("button", { name: "Save ICP" }).click();
  await expect(page.getByText("ICP saved as version 2.")).toBeVisible();
  await expect(page.getByText("2 saved versions")).toBeVisible();
  await expect(summary).toContainText("Only companies with offices in Bengaluru or Pune");
  await expect(page.getByTestId("revision-summary")).toHaveCount(0);

  // Discard: a redraft can be thrown away, back to version 2.
  await page.getByLabel("What should change?").fill("Add hospitals");
  await page.getByRole("button", { name: "Redraft ICP" }).click();
  await expect(page.getByTestId("revision-summary")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Discard changes" }).click();
  await expect(page.getByText("Version 2", { exact: true })).toBeVisible();
  await expect(summary).not.toContainText("Add hospitals");
});

test("ICP: slow model calls show progress at once and block repeat clicks; failures show an error", async ({ page }) => {
  await signIn(page, "icp-slow@acme.test");
  await setUpIcp(page);

  // Make the server actions on this page take 3 seconds, like a live model call.
  let posts = 0;
  await page.route(/\/icp(\?.*)?$/, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    posts++;
    await new Promise((r) => setTimeout(r, 3000));
    return route.continue();
  });

  const show = page.getByRole("button", { name: "Show 5 sample companies" });
  await show.click();
  // Within a moment, not after the call: the button is busy and says what is happening.
  await expect(page.getByTestId("working")).toContainText("Finding 5 companies", { timeout: 1000 });
  await expect(page.getByRole("button", { name: "Finding companies..." })).toBeDisabled({ timeout: 1000 });
  await expect(page.getByTestId("sample-company")).toHaveCount(5, { timeout: 30_000 });
  await expect(page.getByTestId("working")).toHaveCount(0);
  expect(posts).toBe(1);

  await page.getByLabel("What should change?").fill("We sell to small and medium businesses with a large sales and marketing team");
  await page.getByRole("button", { name: "Redraft ICP" }).click();
  await expect(page.getByTestId("working")).toContainText("Redrafting your ICP", { timeout: 1000 });
  await expect(page.getByRole("button", { name: "Redrafting..." })).toBeDisabled();
  await expect(page.getByTestId("revision-summary")).toBeVisible({ timeout: 30_000 });

  // A failed call says so next to the button instead of doing nothing.
  await page.unroute(/\/icp(\?.*)?$/);
  await page.route(/\/icp(\?.*)?$/, (route) => (route.request().method() === "POST" ? route.fulfill({ status: 500, body: "boom" }) : route.continue()));
  await page.getByRole("button", { name: "Show 5 sample companies" }).click();
  await expect(page.getByTestId("action-error")).toContainText("Something went wrong and nothing was changed");
  await expect(page.getByRole("button", { name: "Show 5 sample companies" })).toBeEnabled();
});

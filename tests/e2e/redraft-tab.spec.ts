import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("The Email tab stays while its draft is rewritten, and sample Gmail is labelled", async ({ page }) => {
  await signIn(page, "redraft@acme.test");
  await expect(page.getByTestId("simulated-gmail")).toHaveText("Simulated Gmail");
  await setUpIcp(page);
  await page.goto("/connect");
  await expect(page.getByText("Simulated Gmail and Calendar are connected.")).toBeVisible();

  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });
  await page.getByRole("link", { name: "Review drafts" }).click();
  await expect(page.getByTestId("draft-card")).toHaveCount(10, { timeout: 30_000 });

  const copper = page.getByTestId("draft-card").filter({ hasText: "Copperleaf Bank" });
  const slow = (ms: number) => page.request.post("/api/test/fixtures", { data: { action: "slow-step", step: "draft_writer", ms } });
  expect((await slow(5_000)).ok()).toBe(true);
  try {
    await copper.getByLabel("Email feedback for Copperleaf Bank").fill("Skip the greeting");
    await copper.getByTestId("draft-email").getByRole("button", { name: "Redraft with feedback" }).click();

    // While the new email is written: both tabs are there, Email is selected and says what is happening.
    await expect(copper.getByTestId("redrafting-email")).toContainText("Writing a new draft...");
    await expect(copper.getByRole("tab", { name: "Email" })).toHaveAttribute("aria-selected", "true");
    await copper.getByRole("tab", { name: "LinkedIn" }).click();
    await expect(copper.getByTestId("draft-linkedin")).toBeVisible();
    await copper.getByRole("tab", { name: "Email" }).click();

    // The new draft takes its place without a reload.
    await expect(copper.getByLabel("Email for Copperleaf Bank")).toHaveValue(/^Saw that/, { timeout: 30_000 });
    await expect(copper.getByTestId("redrafting-email")).toHaveCount(0);
    await expect(copper.getByRole("tab", { name: "LinkedIn" })).toBeVisible();
  } finally {
    await slow(0);
  }
});

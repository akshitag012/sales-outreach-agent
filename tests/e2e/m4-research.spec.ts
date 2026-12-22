import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("M4: find leads, watch progress, reject one, export CSV", async ({ page }) => {
  await signIn(page, "research@acme.test");
  await setUpIcp(page);

  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page).toHaveURL(/\/runs\//);
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });
  await expect(page.getByTestId("run-progress")).toHaveText("10 of 10 leads");
  await expect(page.getByTestId("lead-row")).toHaveCount(10);
  await expect(page.getByText("No recent signal")).toBeVisible();

  await page.getByRole("link", { name: "All leads" }).click();
  const row = page.getByTestId("lead-row").filter({ hasText: "Helio Health" });
  // Drafts are written in the background after the run; let them land so the table stops changing.
  await expect(async () => {
    await page.reload();
    await expect(row).toContainText("Drafted", { timeout: 1_000 });
    await row.getByText("Reject", { exact: true }).click();
    await row.getByLabel("Reason for rejecting Helio Health").fill("Already works with a competitor");
    await row.getByRole("button", { name: "Reject lead" }).click({ timeout: 5_000 });
  }).toPass({ timeout: 45_000 });
  await expect(page.getByTestId("lead-row").filter({ hasText: "Helio Health" })).toContainText("Rejected");

  const res = await page.request.get("/api/leads/export");
  expect(res.status()).toBe(200);
  const csv = await res.text();
  const lines = csv.trim().split("\r\n");
  expect(lines[0]).toContain("company,website,stakeholder_name");
  expect(lines).toHaveLength(11);
  expect(csv).toContain("Already works with a competitor");

  // E2: the first export goes through Google's permission screen, later ones update the same sheet.
  await page.goto("/leads");
  await expect(page.getByTestId("sheet-link")).toHaveCount(0);
  await page.getByRole("link", { name: "Export to my Google Sheet" }).click();
  await expect(page.getByTestId("sheet-link")).toContainText("Your leads are in your Google Sheet");
  const link = await page.getByRole("link", { name: "Open my Google Sheet" }).getAttribute("href");
  expect(link).toMatch(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/fixture-sheet-/);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Update my Google Sheet" }).click();
  await expect(page.getByTestId("sheet-link")).toContainText("Your leads are in your Google Sheet");
  await expect(page.getByRole("link", { name: "Open my Google Sheet" })).toHaveAttribute("href", link!);
});

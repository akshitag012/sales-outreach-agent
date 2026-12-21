import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("Leads show the contact's LinkedIn and an About with sources, on the row, the draft card and the CSV", async ({ page }) => {
  await signIn(page, "profile@acme.test");
  await setUpIcp(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });

  const helio = page.getByTestId("lead-row").filter({ hasText: "Helio Health" });
  await expect(helio.getByTestId("linkedin-profile")).toHaveAttribute("href", "https://www.linkedin.com/in/anika-rao-helio-health");
  // The reason is split into what the source reported and what the app concluded.
  await expect(helio.getByTestId("reason-fact")).toContainText("raised a Series B");
  await expect(helio.getByTestId("reason-fact").getByRole("link", { name: /Source, \d{4}/ })).toBeVisible();
  await expect(helio.getByTestId("reason-guess")).toHaveText("New joiners may need a better first week. Guess");
  await helio.getByText("About Anika").click();
  const lines = helio.getByTestId("about-line");
  await expect(lines).toHaveCount(3);
  await expect(lines.nth(0)).toContainText("Head of HR at Helio Health");
  await expect(lines.nth(1).getByRole("link", { name: /Source, \d{4}-\d{2}-\d{2}/ })).toHaveAttribute("href", /news\.example\.test\/helio-health\.test\/talk/);
  await expect(lines.nth(2)).toContainText("Guess");

  // Every lead has a profile: one with no matching LinkedIn result and no Apollo key is not kept.
  await expect(page.getByTestId("lead-row").getByTestId("linkedin-profile")).toHaveCount(10);
  await expect(page.getByTestId("lead-row").filter({ hasText: "KiteKart" })).toHaveCount(0);

  // The draft card shows the same profile.
  await expect(async () => {
    await page.goto("/drafts");
    await expect(page.getByTestId("draft-card").filter({ hasText: "Helio Health" })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  const card = page.getByTestId("draft-card").filter({ hasText: "Helio Health" });
  await expect(card.getByTestId("person-about")).toContainText("About Anika");
  await expect(card.getByTestId("linkedin-profile")).toBeVisible();
  await expect(card.getByTestId("reason-guess")).toContainText("Guess");

  const csv = await (await page.request.get("/api/leads/export")).text();
  expect(csv.split("\r\n")[0]).toContain("linkedin_url,linkedin_source,about");
  expect(csv).not.toContain("LinkedIn not found");
  expect(csv).toContain("Guess: Probably owns the budget");
});

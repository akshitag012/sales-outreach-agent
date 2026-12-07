import { expect, test } from "@playwright/test";
import { connectGoogle, signIn } from "./helpers";

test("M3: learn voice from 10 replied emails, then save a follow up strategy", async ({ page }) => {
  await signIn(page, "voice@acme.test");
  await connectGoogle(page);
  await page.goto("/voice");
  await page.getByRole("button", { name: "Find my outreach emails" }).click();
  const items = page.getByTestId("voice-candidates").locator("li");
  await expect(items).toHaveCount(10);
  await items.first().getByRole("checkbox").uncheck();
  await page.getByRole("button", { name: "Learn my voice" }).click();
  await expect(page.getByTestId("voice-saved")).toContainText("Learned from 9 example emails.");
  await expect(page.getByText("Voice notes")).toBeVisible();

  await page.getByRole("link", { name: "Next: follow up strategy" }).click();
  await page.getByRole("button", { name: "Accept the defaults" }).click();
  await expect(page.getByText("Strategy saved.")).toBeVisible();
  await page.getByLabel("Follow up 2 delay in days").fill("6");
  await page.getByLabel("Follow up 2 purpose").fill("Share a short case study from a similar company.");
  await page.getByRole("button", { name: "Save strategy" }).click();
  await expect(page.getByText("Strategy saved.")).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Follow up 1 delay in days")).toHaveValue("3");
  await expect(page.getByLabel("Follow up 2 delay in days")).toHaveValue("6");
  await expect(page.getByLabel("Follow up 3 delay in days")).toHaveValue("14");
  await expect(page.getByLabel("Follow up 2 purpose")).toHaveValue("Share a short case study from a similar company.");
});

test("M3: with only 3 replied emails the app asks for pasted examples", async ({ page }) => {
  await signIn(page, "few@acme.test");
  await connectGoogle(page);
  await page.goto("/voice");
  await page.getByRole("button", { name: "Find my outreach emails" }).click();
  await expect(page.getByTestId("paste-examples")).toBeVisible();
  await page.getByLabel("Pasted example 1").fill("Hi Maya,\n\nSaw your school won the state science fair. We run quiz days for students.\n\nOpen to a call?\n\nSam");
  await page.getByRole("button", { name: "Learn my voice" }).click();
  await expect(page.getByTestId("voice-saved")).toBeVisible();
});

test("M3: hook idea instead of a learned voice", async ({ page }) => {
  await signIn(page, "hook@acme.test");
  await connectGoogle(page);
  await page.goto("/voice");
  await page.getByRole("button", { name: "Use a hook idea" }).click();
  await page.getByLabel("Hook idea").fill("Open with a 3 question quiz about the lead's organisation.");
  await page.getByRole("button", { name: "Save hook" }).click();
  await expect(page.getByTestId("voice-saved")).toContainText("Using your hook idea.");
});

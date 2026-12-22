import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("Sender name: filled in on connect for a sample account, editable in Settings", async ({ page }) => {
  await signIn(page, "portea-signature@acme.test");
  await page.goto("/settings");
  // Not connected yet: the name is empty and the home page asks for it.
  await expect(page.getByLabel("Your name")).toHaveValue("");
  await page.goto("/dashboard");
  await expect(page.getByText("Add the name your drafts sign off with")).toBeVisible();

  await page.goto("/connect");
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();
  await page.waitForURL(/settings|icp/);
  await page.goto("/settings");
  await expect(page.getByLabel("Your name")).toHaveValue("Ananya Rao");
  await expect(page.getByLabel("Email signature")).toHaveValue("Ananya Rao\nCorporate Partnerships, Portea Medical");

  await page.getByLabel("Your name").fill("Ananya R");
  await page.getByLabel("Email signature").fill("Ananya R\nPartnerships");
  await page.getByTestId("sender-form").getByRole("button", { name: "Save" }).click();
  await page.reload();
  await expect(page.getByLabel("Your name")).toHaveValue("Ananya R");
  await expect(page.getByLabel("Email signature")).toHaveValue("Ananya R\nPartnerships");
});

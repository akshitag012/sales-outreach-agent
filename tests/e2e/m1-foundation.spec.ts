import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

test("M1: sign in creates a workspace, and Delete all my data removes it", async ({ page }) => {
  await signIn(page, "founder@example.com");
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
  await expect(page.getByTestId("workspace-created")).toHaveText(/\d{4}-\d{2}-\d{2}/);

  await page.getByRole("link", { name: "Settings" }).click();
  await page.getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByRole("button", { name: "Delete all my data" }).click();

  await expect(page.getByText("Your workspace and all of its data were deleted.")).toBeVisible();
  // The old session no longer reaches the app.
  await page.goto("/dashboard");
  await expect(page).toHaveURL(/\/$/);
});

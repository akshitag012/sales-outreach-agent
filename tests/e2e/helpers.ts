import { expect, type Page } from "@playwright/test";

export async function signIn(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Test email").fill(email);
  await page.getByRole("button", { name: "Sign in as test user" }).click();
  // The first page of a run is still being compiled, which can take longer than the usual 5 seconds.
  await expect(page.getByTestId("user-email")).toHaveText(email, { timeout: 30_000 });
}

export async function connectGoogle(page: Page) {
  await page.goto("/connect");
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();
  // Connecting moves on to the next setup task; the ICP is the one these tests need.
  await expect(page.getByTestId("setup-bar")).toBeVisible();
  await page.goto("/icp");
}

/** Connect, discover clients, draft and save the ICP through the UI. */
export async function setUpIcp(page: Page) {
  await connectGoogle(page);
  await page.getByRole("button", { name: "Find my clients" }).click();
  await page.getByRole("button", { name: "Draft my ICP" }).click({ timeout: 30_000 });
  await page.getByRole("button", { name: "Save ICP" }).click({ timeout: 30_000 });
  await expect(page.getByText("ICP saved as version 1.")).toBeVisible();
}

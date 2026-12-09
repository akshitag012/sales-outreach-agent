import { expect, type Page } from "@playwright/test";

export async function signIn(page: Page, email: string) {
  await page.goto("/");
  await page.getByLabel("Test email").fill(email);
  await page.getByRole("button", { name: "Sign in as test user" }).click();
  await expect(page.getByTestId("user-email")).toHaveText(email);
}

export async function connectGoogle(page: Page) {
  await page.goto("/connect");
  await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();
  await expect(page).toHaveURL(/\/icp/);
}

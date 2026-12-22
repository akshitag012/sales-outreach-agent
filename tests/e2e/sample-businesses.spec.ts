import { expect, test } from "@playwright/test";
import { signIn } from "./helpers";

for (const [email, clientsShown] of [
  ["portea@acme.test", ["Veridian Infotech", "Kaveri Assure", "Shalimar Hospital", "Banyan Grove"]],
  ["coaching@acme.test", ["Ashoka Ridge", "Westbrook Som", "Foundry Ninety", "Marigold Cg"]],
] as const) {
  test(`Sample business ${email}: connecting finds its own clients`, async ({ page }) => {
    await page.goto("/");
    await expect(page.getByTestId("sample-accounts")).toContainText(email);
    await signIn(page, email);
    await page.goto("/connect");
    await page.getByRole("link", { name: "Connect Gmail and Calendar" }).last().click();
    await page.waitForURL(/settings|icp/);
    await page.goto("/icp");
    await page.getByRole("button", { name: "Find my clients" }).click();
    for (const name of clientsShown) await expect(page.getByText(new RegExp(name, "i")).first()).toBeVisible({ timeout: 60_000 });
    // Nothing from the general demo inbox.
    await expect(page.getByText(/Northwind/i)).toHaveCount(0);
  });
}

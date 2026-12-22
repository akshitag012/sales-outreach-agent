import { expect, test } from "@playwright/test";
import { connectGoogle, signIn } from "./helpers";

test("Digest email: offered once on Home after Gmail connects, opt in, sent only to yourself, opt out in Settings", async ({ page }) => {
  await signIn(page, "digest@acme.test");
  await page.goto("/dashboard");
  await expect(page.getByTestId("digest-offer")).toHaveCount(0); // not before Gmail is connected
  await page.goto("/settings");
  await expect(page.getByRole("checkbox", { name: "Email me my daily digest" })).toHaveCount(0);

  await connectGoogle(page);
  await page.goto("/dashboard");
  const offer = page.getByTestId("digest-offer");
  await expect(offer).toContainText("from your Gmail to digest@acme.test and nobody else");
  await offer.getByRole("button", { name: "Yes, email me" }).click();
  await expect(page.getByTestId("digest-offer")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("digest-offer")).toHaveCount(0); // offered once

  // Settings shows it on; the daily run has nothing to report yet, so nothing is sent.
  await page.goto("/settings");
  const box = page.getByRole("checkbox", { name: "Email me my daily digest" });
  await expect(box).toBeChecked();
  const quiet = await (await page.request.post("/api/test/fixtures", { data: { action: "daily", days: 0 } })).json();
  expect(quiet.emailed).toEqual({ sent: false, skipped: "nothing to report" });

  // Opt out: still nothing sent.
  await box.uncheck();
  await page.locator("form").filter({ has: box }).getByRole("button", { name: "Save" }).click();
  await page.reload();
  await expect(page.getByRole("checkbox", { name: "Email me my daily digest" })).not.toBeChecked();
  const off = await (await page.request.post("/api/test/fixtures", { data: { action: "daily", days: 1 } })).json();
  expect(off.emailed).toEqual({ sent: false, skipped: "not opted in" });
});

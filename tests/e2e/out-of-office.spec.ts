import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("T6b: an out of office reply pauses the lead, shows the return date, and the user can end the pause", async ({ page }) => {
  await signIn(page, "away@acme.test");
  await setUpIcp(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });
  await page.getByRole("link", { name: "Review drafts" }).click();
  const cards = page.getByTestId("draft-card");
  await expect(cards).toHaveCount(10, { timeout: 30_000 });
  const copperCard = cards.filter({ hasText: "Copperleaf Bank" });
  await copperCard.getByTestId("draft-email").getByRole("button", { name: "Approve and create Gmail draft" }).click();
  await expect(page.getByTestId("gmail-draft").filter({ hasText: "Copperleaf Bank" })).toBeVisible();

  const csv = await page.request.get("/api/leads/export").then((r) => r.text());
  const leadEmail = csv.split("\r\n").find((l) => l.startsWith("Copperleaf Bank"))!.match(/[\w.+-]+@[\w.-]+/)![0];
  const act = async (data: object) => {
    const res = await page.request.post("/api/test/fixtures", { data });
    expect(res.ok()).toBe(true);
    return res.json();
  };
  await act({ action: "send-all-drafts" });
  await act({ action: "daily" });
  const back = new Date(Date.now() + 12 * 86_400_000);
  const backText = back.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const backIso = back.toISOString().slice(0, 10);
  await act({ action: "out-of-office", to: leadEmail, text: `I am on leave and will be back on ${backText}.` });

  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Check Gmail now" }).click();
  await expect(page.getByTestId("list-out-of-office")).toContainText(`Copperleaf Bank: back ${backIso}`);
  await expect(page.getByTestId("count-replies")).toHaveText("0");

  // Its LinkedIn draft is held back too.
  await page.goto("/drafts");
  await expect(page.getByTestId("paused-drafts")).toContainText(`Copperleaf Bank, Rhea Kapoor: back ${backIso}`);
  await expect(copperCard).toHaveCount(0);

  // Follow up 1 would be due after 3 days.
  expect((await act({ action: "daily", days: 3.1 })).followUpsDrafted).toBe(0);

  await page.goto("/leads");
  const row = page.getByTestId("lead-row").filter({ hasText: "Copperleaf Bank" });
  await expect(row.getByTestId("out-of-office")).toContainText(`Back ${backIso}. No messages before then.`);
  await row.getByRole("button", { name: "End the pause for Copperleaf Bank" }).click();
  await expect(row.getByTestId("out-of-office")).toHaveCount(0);
  expect((await act({ action: "daily", days: 3.1 })).followUpsDrafted).toBe(1);
});

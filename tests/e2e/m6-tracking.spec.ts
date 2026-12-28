import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("M6: sent detection, follow up after 3 days, reply stops the sequence, home page digest", async ({ page }) => {
  await signIn(page, "tracking@acme.test");
  await setUpIcp(page);
  // Opt in to the digest email from the one-time offer on Home.
  await page.goto("/dashboard");
  await page.getByTestId("digest-offer").getByRole("button", { name: "Yes, email me" }).click();
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });
  await page.getByRole("link", { name: "Review drafts" }).click();
  const cards = page.getByTestId("draft-card");
  await expect(cards).toHaveCount(5, { timeout: 30_000 });

  // Approve Copperleaf's email; the user then sends it from Gmail (simulated in the fixture mailbox).
  await cards.filter({ hasText: "Copperleaf Bank" }).getByTestId("draft-email").getByRole("button", { name: "Approve and create Gmail draft" }).click();
  await expect(page.getByTestId("gmail-draft").filter({ hasText: "Copperleaf Bank" })).toBeVisible();
  const leadEmail = (await page.request.get("/api/leads/export").then((r) => r.text()))
    .split("\r\n")
    .find((l) => l.startsWith("Copperleaf Bank"))!
    .match(/[\w.+-]+@[\w.-]+/)![0];
  expect((await page.request.post("/api/test/fixtures", { data: { action: "send-all-drafts" } })).ok()).toBe(true);

  // T1: the Gmail check notices the send.
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Check Gmail now" }).click();
  await page.goto("/leads");
  const copper = page.getByTestId("lead-row").filter({ hasText: "Copperleaf Bank" });
  await expect(copper).toContainText("Sent");
  await expect(copper).toContainText("Follow up 1");

  // T2 and T5: three days later the daily job drafts follow up 1 and emails the digest.
  const day3 = await (await page.request.post("/api/test/fixtures", { data: { action: "daily", days: 3.1 } })).json();
  expect(day3.followUpsDrafted).toBe(1);
  // The home page digest: drafts awaiting approval, follow ups due, replies.
  expect(day3.digest.awaitingApproval).toHaveLength(7);
  expect(day3.digest.followUpsDue).toEqual([{ company: "Copperleaf Bank", stepNumber: 1 }]);
  expect(day3.digest.replies).toEqual([]);
  // Opted in: the digest went from the user's Gmail to the user, and only to them.
  expect(day3.emailed.sent).toBe(true);
  await page.goto("/dashboard");
  await expect(page.getByTestId("list-follow-ups")).toContainText("Copperleaf Bank: follow up 1");
  await page.goto("/drafts");
  // Only the email went out, so only the email gets a follow up (in the same Gmail thread).
  const followUp = cards.filter({ hasText: "Copperleaf Bank" }).filter({ hasText: "Follow up 1" });
  await expect(followUp.getByTestId("draft-linkedin")).toHaveCount(0);
  await expect(followUp.getByLabel("Email for Copperleaf Bank")).toHaveValue(/Following up on my note about Copperleaf Bank/);

  // T3: the lead replies; the next check marks Replied and the follow up leaves the queue.
  expect((await page.request.post("/api/test/fixtures", { data: { action: "reply", to: leadEmail } })).ok()).toBe(true);
  await page.goto("/dashboard");
  await page.getByRole("button", { name: "Check Gmail now" }).click();
  await expect(page.getByTestId("count-replies")).toHaveText("1");
  // 4 other leads' drafts (email and LinkedIn); Copperleaf's follow up and LinkedIn draft left the queue.
  await expect(page.getByTestId("count-awaiting")).toHaveText("5");
  await expect(page.getByTestId("count-follow-ups")).toHaveText("0");
  await page.goto("/drafts");
  await expect(cards.filter({ hasText: "Copperleaf Bank" })).toHaveCount(0);
  await page.goto("/leads");
  await expect(page.getByTestId("lead-row").filter({ hasText: "Copperleaf Bank" })).toContainText("Replied");

  // The next daily run drafts nothing more for a lead that replied.
  const day10 = await (await page.request.post("/api/test/fixtures", { data: { action: "daily", days: 10 } })).json();
  expect(day10.followUpsDrafted).toBe(0);

  // The admin page is only for ADMIN_EMAILS.
  const res = await page.goto("/admin");
  expect(res?.status()).toBe(404);
});

test("M6: the admin page shows pilot metrics to an admin", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/admin");
  await expect(page.getByRole("heading", { name: "Users" })).toBeVisible();
  const row = page.getByTestId("admin-row").filter({ hasText: "tracking@acme.test" });
  await expect(row).toContainText("100% (1 of 1)"); // approved without edits
  await expect(row).toContainText("0 of 5"); // leads rejected
  await expect(row).toContainText("(1 of 1)"); // replies per contacted lead

  // The admin opens that user's workspace to set it up, sees whose it is, and goes back.
  await row.getByTestId("act-as-setup").click();
  await expect(page.getByTestId("acting-as")).toContainText("tracking@acme.test");
  await expect(page.getByTestId("user-email")).toHaveText("admin@example.com");
  await page.goto("/outreach");
  await expect(page.getByTestId("acting-as")).toBeVisible();
  await expect(page.getByTestId("connect-gmail")).toHaveCount(0); // their Gmail is theirs to connect
  await page.getByRole("button", { name: "Back to my workspace" }).click();
  await expect(page.getByTestId("acting-as")).toHaveCount(0);
  await expect(page).toHaveURL(/\/outreach/); // their own workspace, still in Outreach AI
});

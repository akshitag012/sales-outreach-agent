import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

test("M5: drafts appear after a run; approve, edit, feedback, reject, LinkedIn copy and mark sent", async ({ page, context }) => {
  // Copy and open must never load LinkedIn during tests either: block it at the browser.
  const linkedinRequests: string[] = [];
  await context.route(/linkedin\.com/, (route) => {
    linkedinRequests.push(route.request().url());
    return route.abort();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(page, "drafts@acme.test");
  await setUpIcp(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });

  await page.getByRole("link", { name: "Review drafts" }).click();
  const cards = page.getByTestId("draft-card");
  await expect(cards).toHaveCount(8, { timeout: 30_000 });
  await expect(page.getByText("Could not draft")).toBeVisible();

  // Approve an email unedited: it becomes a Gmail draft.
  const copper = cards.filter({ hasText: "Copperleaf Bank" });
  await expect(copper.getByTestId("draft-length")).toContainText("of 120 words");
  await copper.getByRole("button", { name: "Approve and create Gmail draft" }).click();
  await expect(page.getByTestId("gmail-draft").filter({ hasText: "Copperleaf Bank" })).toBeVisible();
  await expect(cards).toHaveCount(7);

  // Feedback redrafts the message without the greeting.
  const ridge = cards.filter({ hasText: "Ridgeline Learning" });
  const box = ridge.getByLabel("Message for Ridgeline Learning");
  await expect(box).toHaveValue(/^Hi Isha/);
  await ridge.getByLabel("Feedback for Ridgeline Learning").fill("Skip the greeting");
  await ridge.getByRole("button", { name: "Redraft with feedback" }).click();
  await expect(page.getByLabel("Message for Ridgeline Learning")).not.toHaveValue(/^Hi /, { timeout: 30_000 });

  // Edit a LinkedIn message, approve it, copy and open, then mark as sent.
  const helio = cards.filter({ hasText: "Helio Health" });
  await expect(helio.getByTestId("draft-length")).toContainText("of 300 characters");
  await helio.getByLabel("Message for Helio Health").fill("Hi Anika, saw Helio Health raised a Series B. Open to a short call next week? Sam");
  await helio.getByRole("button", { name: "Save edits and approve" }).click();
  const toSend = page.getByTestId("linkedin-to-send").filter({ hasText: "Helio Health" });
  await expect(toSend).toContainText("Open to a short call next week?");
  const popupPromise = page.waitForEvent("popup");
  await toSend.getByRole("button", { name: "Copy and open LinkedIn for Helio Health" }).click();
  const popup = await popupPromise;
  // The blocked navigation shows an error page; the request it tried is what matters.
  await expect.poll(() => linkedinRequests.join(" ")).toContain("linkedin.com/in/anika-rao");
  await popup.close();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Open to a short call next week?");
  await toSend.getByRole("button", { name: "Mark Helio Health as sent" }).click();
  await expect(page.getByTestId("linkedin-to-send").filter({ hasText: "Helio Health" })).toHaveCount(0);

  // Reject a lead from its draft.
  const fc = cards.first();
  const company = (await fc.getAttribute("data-company"))!;
  await fc.getByText("Reject lead").click();
  await fc.getByLabel(`Reason for rejecting ${company}`).fill("Not our sector");
  await fc.getByRole("button", { name: "Reject", exact: true }).click();
  await expect(page.locator(`[data-company="${company}"]`)).toHaveCount(0);

  await page.goto("/leads");
  await expect(page.getByTestId("lead-row").filter({ hasText: "Helio Health" })).toContainText("Sent");
  await expect(page.getByTestId("lead-row").filter({ hasText: "Copperleaf Bank" })).toContainText("Approved");
  await expect(page.getByTestId("lead-row").filter({ hasText: company })).toContainText("Rejected");
  // The only LinkedIn navigation was the user's own click, and it was blocked in the test browser.
  expect(linkedinRequests.every((u) => u.includes("linkedin.com/in/anika-rao"))).toBe(true);
});

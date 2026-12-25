import { expect, test } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

const CONNECTIONS = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,,Helio Health Pvt. Ltd.,"Director, People",15 Mar 2024
Arun,Shah,https://www.linkedin.com/in/arun-shah,,Somewhere Else,CFO,02 Jan 2025
`;

test("User view: today's leads, lead feedback, warm paths, tone feedback and the guided LinkedIn send", async ({ page, context }) => {
  const linkedinRequests: string[] = [];
  await context.route(/linkedin\.com/, (route) => {
    linkedinRequests.push(route.request().url());
    return route.abort();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(page, "today@acme.test");
  await setUpIcp(page);
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await expect(page.getByTestId("run-status")).toHaveText("Finished", { timeout: 60_000 });

  // Connections first, so the cards show who the user knows.
  await page.goto("/warm");
  await page.getByTestId("conn-file").setInputFiles({ name: "Connections.csv", mimeType: "text/csv", buffer: Buffer.from(CONNECTIONS) });
  await page.getByTestId("conn-upload").click();
  await expect(page.getByTestId("conn-status")).toContainText("Added 2 connections");

  await page.goto("/today");
  const cards = page.getByTestId("lead-card");
  await expect(cards.first()).toBeVisible({ timeout: 30_000 });
  await expect(cards.filter({ has: page.getByTestId("draft-editor") })).toHaveCount(10, { timeout: 30_000 });
  await expect(page.getByTestId("count-new")).toHaveText("10");
  await expect(page.locator("h1")).toContainText("10 new leads");
  if (process.env.SHOTS) {
    await page.screenshot({ path: process.env.SHOTS + "/today-top.png" });
    await page.screenshot({ path: process.env.SHOTS + "/today-full.png", fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: process.env.SHOTS + "/today-mobile.png" });
    await page.setViewportSize({ width: 1440, height: 900 });
  }

  // Warm paths: the connection at Helio Health shows on its card, and choosing her rewrites the drafts.
  const helio = cards.filter({ hasText: "Helio Health" });
  await expect(helio.getByTestId("warm-connections")).toContainText("Priya Nair");
  await helio.getByTestId("warm-connections").getByText("Priya Nair").click();
  await expect(helio.getByTestId("warm-name")).toHaveValue("Priya Nair");
  await helio.getByTestId("warm-save").click();
  await expect(helio.getByTestId("warm-status")).toContainText("Rewriting the drafts to mention Priya Nair");
  await expect(helio.getByTestId("draft-editor").first()).toBeVisible({ timeout: 30_000 });
  await expect(helio).toContainText("Warm: Priya Nair");

  // Lead feedback: not a fit needs a reason, and removes the lead.
  const ridge = cards.filter({ hasText: "Ridgeline Learning" });
  await ridge.getByTestId("fit-bad").click();
  await expect(ridge.getByTestId("fit-save")).toBeDisabled();
  await ridge.getByRole("button", { name: "Too small" }).click();
  await ridge.getByTestId("fit-save").click();
  await expect(cards.filter({ hasText: "Ridgeline Learning" })).toHaveCount(0);

  // Good fit with a note.
  const copper = cards.filter({ hasText: "Copperleaf Bank" });
  await copper.getByTestId("fit-good").click();
  await copper.getByRole("button", { name: "Right industry" }).click();
  await copper.getByTestId("fit-save").click();
  await expect(copper.getByTestId("fit-saved")).toContainText("More leads like this one");

  // Tone feedback rewrites the draft.
  await copper.getByRole("button", { name: "Shorter" }).click();
  await copper.getByTestId("rewrite").click();
  await expect(copper.getByTestId("editor-status").or(copper.getByTestId("writing"))).toBeVisible();

  // Edit and approve a LinkedIn message, then the guided send.
  await helio.getByTestId("tab-linkedin").click();
  const body = helio.getByTestId("draft-body");
  await body.fill("Hi Anika, we both know Priya Nair. Saw Helio Health raised a Series B. Open to a short call next week?");
  await expect(helio.getByTestId("teaches-voice")).toBeVisible();
  await helio.getByTestId("approve").click();
  const send = helio.getByTestId("linkedin-send");
  await expect(send).toBeVisible();
  await expect(send.getByTestId("linkedin-text")).toContainText("we both know Priya Nair");
  await send.getByTestId("copy-linkedin").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Open to a short call next week?");
  await send.getByTestId("copy-chrome-prompt").click();
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  expect(prompt).toContain("Stop before clicking Send");
  expect(prompt).toContain("Open to a short call next week?");
  await expect(send.getByTestId("open-linkedin")).toHaveAttribute("target", "_blank");
  if (process.env.SHOTS) await send.screenshot({ path: process.env.SHOTS + "/send.png" });
  await send.getByTestId("mark-sent").click();
  await expect(helio.getByTestId("linkedin-send")).toHaveCount(0);

  // The help page explains sending by hand and Claude in Chrome, with the risks.
  await page.goto("/help/linkedin");
  await expect(page.getByTestId("chrome-prompt")).toContainText("Do not click Send");
  await expect(page.getByText("at your own risk")).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: process.env.SHOTS + "/help.png", fullPage: true });

  expect(linkedinRequests).toEqual([]);
});

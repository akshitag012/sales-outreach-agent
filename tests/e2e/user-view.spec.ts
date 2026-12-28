import { expect, test, type Locator, type Page } from "@playwright/test";
import { setUpIcp, signIn } from "./helpers";

const CONNECTIONS = `Notes:
"When exporting your connection data, you may notice that some of the email addresses are missing."

First Name,Last Name,URL,Email Address,Company,Position,Connected On
Priya,Nair,https://www.linkedin.com/in/priya-nair,,Helio Health Pvt. Ltd.,"Director, People",15 Mar 2024
Arun,Shah,https://www.linkedin.com/in/arun-shah,,Somewhere Else,CFO,02 Jan 2025
`;

const shot = async (page: Page, name: string, fullPage = false) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
};

test("Outreach AI: every lead on one page, verdicts, emails, warm paths, tone feedback and the LinkedIn send", async ({ page, context }) => {
  const linkedinRequests: string[] = [];
  await context.route(/linkedin\.com/, (route) => {
    linkedinRequests.push(route.request().url());
    return route.abort();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);

  await signIn(page, "today@acme.test");
  // Without a profile and without leads there is nothing to show here, so the user is taken to the setup.
  await page.goto("/outreach");
  await expect(page).toHaveURL(/\/outreach\/start$/);
  await setUpIcp(page);
  await page.goto("/outreach");
  await expect(page.locator("h1")).toHaveText("No leads yet");
  await expect(page.getByTestId("leads-empty").getByRole("link")).toHaveAttribute("href", "/outreach/profile");

  // Connections first, so the leads show who the user knows.
  await page.goto("/outreach/warm");
  await page.getByTestId("conn-file").setInputFiles({ name: "Connections.csv", mimeType: "text/csv", buffer: Buffer.from(CONNECTIONS) });
  await page.getByTestId("conn-upload").click();
  await expect(page.getByTestId("conn-status")).toContainText("Added 2 connections");

  // The page follows the search on its own, and then says how it ended.
  await page.goto("/leads");
  await page.getByRole("button", { name: "Find leads" }).click();
  await page.goto("/outreach");
  await expect(page.getByTestId("search-strip")).toContainText(/Finding leads: \d of 5|Found 5 leads/);
  await expect(page.getByTestId("search-strip")).toContainText("Found 5 leads", { timeout: 60_000 });

  // The old address still leads here.
  await page.goto("/today");
  await expect(page).toHaveURL(/\/outreach$/);
  await expect(page).toHaveTitle("Leads | Outreach AI");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Leads", "Who we look for", "Warm paths", "Account"]);

  // All leads, collapsed.
  // Leads and drafts opened before stay on the page, hidden, so only the visible ones count.
  const cards = page.getByTestId("lead-card").filter({ visible: true });
  await expect(cards).toHaveCount(5, { timeout: 30_000 });
  await expect(cards.getByTestId("lead-status").filter({ hasText: /^Review \d drafts?$/ })).toHaveCount(5, { timeout: 30_000 });
  await expect(page.getByTestId("lead-detail").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator("h1")).toHaveText("5 new leads today, 5 waiting for you");
  await expect(page.getByTestId("matched-on").getByRole("link", { name: "Edit" })).toHaveAttribute("href", "/outreach/profile");
  await expect(page.getByTestId("nothing-to-do")).toHaveCount(0);
  await expect(page.getByTestId("list-all")).toContainText("5");
  await expect(page.getByTestId("list-todo")).toContainText("5");
  await shot(page, "leads");

  // Any number can be open at once, and all of them close together.
  await page.getByTestId("open-all").click();
  await expect(page.getByTestId("lead-detail").filter({ visible: true })).toHaveCount(5);
  await page.getByTestId("open-all").click();
  await expect(page.getByTestId("lead-detail").filter({ visible: true })).toHaveCount(0);
  const open = async (company: string) => {
    const card = page.locator(`[data-testid="lead-card"][data-company="${company}"]`);
    await card.getByTestId("lead-line").click();
    await expect(card.getByTestId("lead-detail")).toBeVisible();
    return card;
  };

  // Contact details, the person and who the user knows wait behind a click.
  const drawer = async (card: Locator, name: string) => {
    const d = card.getByTestId(`drawer-${name}`);
    if (!(await d.evaluate((el: HTMLDetailsElement) => el.open))) await d.locator("summary").click();
    return d;
  };

  // Warm paths: the connection at Helio Health shows on its lead, and choosing her rewrites the drafts.
  const helio = await open("Helio Health");
  await shot(page, "lead-open", true);
  await expect(helio.getByTestId("reason-fact")).toContainText("raised a Series B");
  await expect(helio.getByTestId("reason-guess")).toBeVisible();
  await expect(helio.getByTestId("warm-connections")).toBeHidden();
  await expect(await drawer(helio, "warm")).toContainText("Priya Nair");
  await expect(await drawer(helio, "about-person")).toContainText("Head of HR at Helio Health");
  await helio.getByTestId("warm-connections").getByText("Priya Nair").click();
  await expect(helio.getByTestId("warm-name")).toHaveValue("Priya Nair");
  await helio.getByTestId("warm-save").click();
  await expect(helio.getByTestId("warm-status")).toContainText("Saved.");
  await expect(helio.getByTestId("draft-editor").filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });

  // Helio Health publishes no address, so the user can add one. The missing email draft is then written.
  await helio.getByTestId("tab-address").click();
  await helio.getByTestId("find-email").click();
  await expect(helio.getByTestId("email-status")).toContainText("No published address found");
  await helio.getByTestId("add-email").click();
  await helio.getByTestId("email-input").fill("anika@helio-health.test");
  await helio.getByTestId("save-email").click();
  await expect(helio.getByTestId("tab-address")).toHaveCount(0);
  await drawer(helio, "contact");
  await expect(helio.getByTestId("email-address")).toHaveText("anika@helio-health.test");
  await expect(helio.getByTestId("tab-email")).toBeVisible({ timeout: 30_000 });

  // Not a fit needs a reason. The lead closes, stays on the page and moves to its own list.
  await page.getByTestId("list-todo").click();
  const ridge = await open("Ridgeline Learning");
  await ridge.getByTestId("fit-bad").click();
  await expect(ridge.getByTestId("fit-save")).toBeDisabled();
  await ridge.getByRole("button", { name: "Too small" }).click();
  await ridge.getByTestId("fit-save").click();
  await expect(ridge).toBeHidden();
  await expect(page.getByTestId("list-todo")).toContainText("4");
  await page.getByTestId("list-bad").click();
  await expect(cards).toHaveCount(1);
  await expect(ridge.getByTestId("verdict")).toHaveText("Not a fit");

  // Changing the verdict brings it back with its drafts, and an open lead does not vanish from the list.
  await ridge.getByTestId("lead-line").click();
  await expect(ridge.getByTestId("fit-saved")).toContainText("Too small");
  await expect(ridge.getByTestId("draft-editor").filter({ visible: true })).toHaveCount(0);
  await ridge.getByTestId("fit-good").click();
  await expect(ridge.getByTestId("verdict")).toHaveText("Good fit");
  await expect(ridge.getByTestId("draft-editor").filter({ visible: true })).toBeVisible();

  // A published address shows with its page, and is saved only when the user picks it.
  await ridge.getByTestId("tab-address").click();
  await ridge.getByTestId("find-email").click();
  await expect(ridge.getByTestId("found-email")).toContainText("isha.menon@ridgeline-learning.test");
  await expect(ridge.getByRole("link", { name: "See the page" })).toHaveAttribute("href", "https://ridgeline-learning.test/team");
  if (process.env.SHOTS) await ridge.screenshot({ path: `${process.env.SHOTS}/found-email.png` });
  await ridge.getByTestId("use-email").click();
  await expect(ridge.getByTestId("tab-address")).toHaveCount(0);
  await drawer(ridge, "contact");
  await expect(ridge.getByTestId("email-address")).toHaveText("isha.menon@ridgeline-learning.test");
  await expect(ridge.getByTestId("tab-email")).toBeVisible({ timeout: 30_000 });

  // Good fit saves on the click. The reason comes after, if the user wants to give one.
  await page.getByTestId("list-all").click();
  const copper = await open("Copperleaf Bank");
  await copper.getByTestId("fit-good").click();
  await expect(copper.getByTestId("fit-saved")).toContainText("more like this");
  await copper.getByTestId("fit-edit").click();
  await copper.getByRole("button", { name: "Right industry" }).click();
  await copper.getByTestId("fit-save").click();
  await expect(copper.getByTestId("fit-saved")).toContainText("Right industry");

  // What the user typed is still there after switching tabs, and after closing the lead.
  const body = copper.getByTestId("draft-body").filter({ visible: true });
  const written = await body.inputValue();
  await body.fill(`${written} One more line.`);
  await copper.getByTestId("tab-linkedin").click();
  await expect(body).not.toHaveValue(/One more line/);
  await copper.getByTestId("tab-email").click();
  await copper.getByTestId("lead-line").click();
  await expect(copper.getByTestId("lead-detail")).toBeHidden();
  await copper.getByTestId("lead-line").click();
  await expect(body).toHaveValue(/One more line/);
  await body.fill(written);

  // Approve stays at the foot of the window, also with the longest email on a small laptop.
  await page.setViewportSize({ width: 1280, height: 800 });
  await body.fill(Array.from({ length: 118 }, (_, i) => (i % 20 === 19 ? "word.\n\n" : "word")).join(" "));
  await expect(copper.getByTestId("draft-count").filter({ visible: true })).toHaveText("118 of 120 words");
  await copper.getByTestId("tab-email").evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(copper.getByTestId("approve").filter({ visible: true })).toBeInViewport({ ratio: 1 });
  await body.fill(written);

  // Not sending on a channel can be undone.
  await copper.getByTestId("tab-linkedin").click();
  await copper.getByTestId("skip-channel").filter({ visible: true }).click();
  await expect(copper.getByTestId("tab-linkedin")).toHaveCount(0);
  await copper.getByTestId("skipped-linkedin").getByRole("button").click();
  await expect(copper.getByTestId("tab-linkedin")).toBeVisible();
  await copper.getByTestId("tab-email").click();

  // Tone feedback rewrites the draft.
  await expect(copper.getByTestId("draft-body").filter({ visible: true })).toHaveValue(/We work with/);
  await expect(copper.getByRole("button", { name: "Shorter" })).toBeHidden();
  await copper.getByTestId("change-wording").filter({ visible: true }).click();
  await copper.getByRole("button", { name: "Shorter" }).click();
  await copper.getByTestId("rewrite").filter({ visible: true }).click();
  await expect(copper.getByTestId("draft-body").filter({ visible: true })).not.toHaveValue(/We work with/, { timeout: 30_000 });

  // Edit and approve a LinkedIn message, then send it by hand: one button to copy and open, one to say it is sent.
  await open("Helio Health");
  await helio.getByTestId("tab-linkedin").click();
  await helio.getByTestId("draft-body").filter({ visible: true }).fill("Hi Anika, we both know Priya Nair. Saw Helio Health raised a Series B. Open to a short call next week?");
  await expect(helio.getByTestId("teaches-voice").filter({ visible: true })).toBeVisible();
  await helio.getByTestId("approve").filter({ visible: true }).click();
  const send = helio.getByTestId("linkedin-send");
  await expect(send.getByTestId("linkedin-text")).toContainText("we both know Priya Nair");
  await expect(send.getByRole("button")).toHaveText(["Copy and open LinkedIn", "I sent it"]);
  await shot(page, "send", true);
  const popup = context.waitForEvent("page");
  await send.getByTestId("copy-open").click();
  const profile = await popup;
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain("Open to a short call next week?");
  await profile.close();
  await page.bringToFront();
  await send.getByTestId("mark-sent").click();
  // The lead stays open and moves on to its email.
  await expect(helio.getByTestId("linkedin-send")).toHaveCount(0);
  await expect(helio.getByTestId("sent-list")).toContainText("we both know Priya Nair");
  await page.getByTestId("list-contacted").click();
  await expect(cards).toHaveCount(1);
  await page.getByTestId("list-all").click();
  await shot(page, "leads-later");
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, "phone");
  await open("Copperleaf Bank");
  await shot(page, "phone-open", true);
  for (const width of [390, 820, 1280]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }

  // An approved email goes to Gmail drafts, and the bar offers the next step: this lead's other message.
  await copper.getByTestId("approve").filter({ visible: true }).click();
  await expect(copper.getByTestId("email-saved")).toContainText("In your Gmail drafts.");
  await copper.getByTestId("next-step").filter({ visible: true }).getByRole("button", { name: "Review the LinkedIn note" }).click();
  await expect(copper.getByTestId("draft-editor").filter({ visible: true })).toHaveAttribute("data-channel", "linkedin");

  // Without Gmail the same email can still be used: approve and copy, send it from another app, and say so.
  await page.goto("/outreach/account");
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(page.getByRole("button", { name: "Disconnect" })).toHaveCount(0);
  await page.goto("/outreach");
  await expect(page.getByTestId("connect-gmail")).toBeVisible();
  await open("Helio Health");
  await helio.getByTestId("approve").filter({ visible: true, hasText: "Approve and copy" }).click();
  const mail = helio.getByTestId("email-send");
  await expect(mail.getByTestId("open-mail")).toHaveAttribute("href", /^mailto:anika@helio-health\.test\?subject=.+&body=.+/);
  await expect(mail).toContainText("Subject and message are copied.");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain((await mail.getByTestId("approved-text").innerText()).slice(0, 40));
  await expect(helio.getByTestId("lead-status")).toHaveText("Send the email");
  await mail.getByTestId("mark-sent").click();
  await expect(helio.getByTestId("lead-status")).toHaveText(/^Sent \d/);
  await expect(page.getByTestId("nothing-to-do")).toHaveCount(0);
  // With nothing left on this lead, the bar leads on to the next one that waits.
  await helio.getByTestId("next-step").getByRole("button").click();
  await expect(helio.getByTestId("lead-detail")).toBeHidden();
  await expect(page.getByTestId("lead-detail").filter({ visible: true })).toHaveCount(1);

  // Out of the menu for now. The page itself still explains sending by hand and Claude in Chrome, with the risks.
  await page.goto("/help/linkedin");
  await expect(page).toHaveURL(/\/outreach\/help\/linkedin$/);
  await expect(page.getByTestId("chrome-prompt")).toContainText("Do not click Send");
  await expect(page.getByText("at your own risk")).toBeVisible();

  // The only LinkedIn page opened is the one the user clicked.
  expect(linkedinRequests).toHaveLength(1);

  // Outreach AI has its own way in and out.
  await page.getByTestId("sign-out").click();
  await expect(page).toHaveURL(/\/outreach\/sign-in$/);
  await shot(page, "sign-in");
  await page.goto("/outreach/account");
  await expect(page).toHaveURL(/\/outreach\/sign-in$/);
  await page.getByLabel("Test email").fill("today@acme.test");
  await page.getByRole("button", { name: "Sign in as test user" }).click();
  await expect(page).toHaveURL(/\/outreach$/);
  await expect(cards).toHaveCount(5);

  // With the session gone, a click leads to the sign in page and does not show an error.
  await open("Fixture Company 2");
  await context.clearCookies();
  await page.getByTestId("fit-good").filter({ visible: true }).click();
  await expect(page).toHaveURL(/\/outreach\/sign-in$/);
  await page.getByLabel("Test email").fill("today@acme.test");
  await page.getByRole("button", { name: "Sign in as test user" }).click();
  await expect(page).toHaveURL(/\/outreach$/);

  // Connecting Gmail from here comes back here, not to the setup pages.
  await page.goto("/api/google/connect?for=outreach");
  await expect(page).toHaveURL(/\/outreach$/);
});

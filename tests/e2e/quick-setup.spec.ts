import { expect, test, type Page } from "@playwright/test";

const NOTES = "We work with Acme Burgers now. We are talking to Copperleaf Bank. We did a project for Helio Health last year.";
const FILE = "Northstar Learning, notes for a proposal.\nWe run short onboarding programmes for new managers at companies that open new sites.\n";

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
};

async function signIn(page: Page, email: string) {
  await page.goto("/outreach/sign-in");
  await page.getByLabel("Test email").fill(email);
  await page.getByRole("button", { name: "Sign in as test user" }).click();
  await expect(page).not.toHaveURL(/sign-in/);
}

const noSideways = async (page: Page, width: number) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

test("Quick setup: a document and a few notes become a client list, and the list finds leads", async ({ page }) => {
  await signIn(page, "quick@acme.test");

  // Nothing is built yet, so the second screen leads to the first.
  await page.goto("/outreach/profile");
  await expect(page).toHaveURL(/\/outreach\/start$/);
  await expect(page.getByTestId("build")).toBeDisabled();

  // Screen 1. None of the three ways is required, and what is typed is saved without a button.
  await page.getByTestId("company").fill("Northstar Learning");
  await page.getByTestId("doc-input").setInputFiles({ name: "Proposal notes.txt", mimeType: "text/plain", buffer: Buffer.from(FILE) });
  await page.getByTestId("notes").fill(NOTES);
  const row = page.getByTestId("doc-row").filter({ hasText: "Proposal notes.txt" });
  await expect(row).not.toContainText(/Sending|Reading/, { timeout: 30_000 });
  await expect(page.getByTestId("notes")).toHaveValue(NOTES); // still there after the page refreshed itself
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByTestId("notes")).toHaveValue(NOTES);
  await expect(page.getByTestId("company")).toHaveValue("Northstar Learning");
  await expect(page.getByTestId("using")).toContainText("1 file and your notes");
  await shot(page, "quick-start");

  // The build shows its steps, then moves on to the second screen on its own.
  await page.getByTestId("build").click();
  await expect(page).toHaveURL(/\/outreach\/profile$/, { timeout: 60_000 });

  // Screen 2. Each company is under the way it is known, with where that came from.
  const client = (group: string, company: string) => page.getByTestId(`group-${group}`).locator(`[data-testid="client"][data-company="${company}"]`);
  await expect(client("current", "Acme Burgers")).toBeVisible();
  await expect(client("talking", "Copperleaf Bank")).toBeVisible();
  await expect(client("past", "Helio Health")).toBeVisible();
  await expect(client("current", "Acme Burgers")).toContainText("From your notes");
  await expect(page.getByTestId("whoWeSellTo").first()).toBeVisible();
  await expect(page.getByTestId("contact").first()).toBeVisible();
  await shot(page, "quick-profile");

  // Until a search has run, Leads says what is left to do and leads back here. So does the first screen.
  const leadsLink = page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Leads" });
  await leadsLink.click();
  await expect(page).toHaveURL(/\/outreach$/);
  await expect(page.getByTestId("leads-empty")).toContainText("then press Find leads");
  await shot(page, "quick-leads-before-search");
  await page.getByTestId("leads-empty").getByRole("link", { name: "Check the list" }).click();
  await expect(page).toHaveURL(/\/outreach\/profile$/);
  await page.goto("/outreach/start");
  await expect(page.getByTestId("has-list")).toContainText("The list is ready");
  await shot(page, "quick-start-ready");
  await page.getByTestId("check-list").click();
  await expect(page).toHaveURL(/\/outreach\/profile$/);
  await expect(page.getByTestId("find-leads")).toBeEnabled();

  // Editing a row saves at once. It moves to its new group when the editor closes.
  await client("current", "Acme Burgers").getByRole("button", { name: "Edit Acme Burgers" }).click();
  const editor = page.getByTestId("client-editor");
  await editor.getByTestId("edit-work").fill("Trains every new store manager");
  await editor.getByTestId("relation-past").click();
  await expect(editor.getByText("Saved")).toBeVisible();
  await editor.getByTestId("edit-done").click();
  await expect(client("past", "Acme Burgers")).toContainText("Trains every new store manager");
  await page.reload();
  await expect(client("past", "Acme Burgers")).toContainText("Trains every new store manager");
  await page.setViewportSize({ width: 390, height: 844 });
  await noSideways(page, 390);
  await page.setViewportSize({ width: 1280, height: 720 });

  // The search starts from here and the first lead arrives on the leads page.
  if (!(await page.getByTestId("offer").inputValue())) await page.getByTestId("offer").fill("Northstar Learning runs short programmes for new managers.");
  await page.getByTestId("sender").fill("Sam Iyer");
  await page.getByTestId("find-leads").click();
  await expect(page).toHaveURL(/\/outreach$/, { timeout: 30_000 });
  await expect(page.getByTestId("lead-card").filter({ visible: true }).first()).toBeVisible({ timeout: 60_000 });

  // Coming back, the first screen says there is a list, and nothing typed is gone.
  await page.goto("/outreach/start");
  await expect(page.getByTestId("has-list")).toBeVisible();
  await expect(page.getByTestId("notes")).toHaveValue(NOTES);
});

test("Quick setup: an admin opens a client workspace, and both setups lead to each other", async ({ page }) => {
  await signIn(page, "admin@example.com");
  await page.goto("/outreach/start");

  // The original setup is one click away, and so is the way back.
  await page.getByTestId("original-setup").click();
  await expect(page).not.toHaveURL(/\/outreach/);
  await page.getByTestId("quick-setup").click();
  await expect(page).toHaveURL(/\/outreach\/start$/);

  // The menu works from the keyboard.
  await page.getByTestId("workspace").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("workspace-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("workspace-menu")).toHaveCount(0);
  await expect(page.getByTestId("workspace")).toBeFocused();

  // A new client opens at once, empty, and the page says whose workspace it is.
  await page.getByTestId("workspace").click();
  await page.getByTestId("new-client").click();
  await page.getByTestId("new-client-company").fill("Harrow Interiors");
  await page.getByTestId("new-client-save").click();
  await expect(page.getByTestId("acting-as")).toContainText("Harrow Interiors");
  await expect(page).toHaveURL(/\/outreach\/start$/);
  await expect(page.getByTestId("company")).toHaveValue("Harrow Interiors");
  await expect(page.getByTestId("email-not-yours")).toBeVisible(); // only the client can connect their email
  await expect(page.getByTestId("connect-gmail")).toHaveCount(0);
  await page.getByTestId("notes").fill("Works with now: Acme Burgers");
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();

  // Back in the admin's own workspace, none of it shows.
  await page.getByRole("button", { name: "Back to my workspace" }).click();
  await expect(page.getByTestId("acting-as")).toHaveCount(0);
  await page.goto("/outreach/start");
  await expect(page.getByTestId("notes")).toHaveValue("");

  // The client can be deleted, once DELETE is typed.
  await page.getByTestId("workspace").click();
  await page.getByTestId("workspace-menu").getByRole("button", { name: /Harrow Interiors/ }).click();
  await expect(page.getByTestId("acting-as")).toContainText("Harrow Interiors");
  await page.goto("/outreach/account");
  await expect(page.getByTestId("delete-all")).toHaveCount(0);
  await page.getByTestId("delete-client").getByLabel("Type DELETE to confirm").fill("DELETE");
  await page.getByTestId("delete-client").getByRole("button").click();
  await expect(page.getByTestId("acting-as")).toHaveCount(0);
  await page.getByTestId("workspace").click();
  await expect(page.getByTestId("workspace-menu")).not.toContainText("Harrow Interiors");
});

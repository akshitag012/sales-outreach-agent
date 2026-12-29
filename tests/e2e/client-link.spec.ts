import { expect, test, type Page } from "@playwright/test";

const shot = async (page: Page, name: string, fullPage = false) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
};
const noSideways = async (page: Page, width: number) => expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);

test("Client link: a client opens their leads with a password, works on them, and reaches nothing else", async ({ page: admin, browser }) => {
  test.setTimeout(180_000);
  // The admin makes a client workspace and finds leads for it.
  await admin.goto("/outreach/sign-in");
  await admin.getByLabel("Test email").fill("link-admin@example.com");
  await admin.getByRole("button", { name: "Sign in as test user" }).click();
  // This test can be the first of all, and the server then still has to build the page.
  await expect(admin).not.toHaveURL(/sign-in/, { timeout: 30_000 });
  await admin.goto("/outreach/start");
  await expect(admin.getByTestId("share")).toHaveCount(0); // the admin's own leads are not shared
  await admin.getByTestId("workspace").click();
  await admin.getByTestId("new-client").click();
  await admin.getByTestId("new-client-company").fill("Harrow Interiors");
  await admin.getByTestId("new-client-save").click();
  await expect(admin.getByTestId("acting-as")).toContainText("Harrow Interiors");
  await admin.getByTestId("notes").fill("We work with Acme Burgers now. We are talking to Copperleaf Bank.");
  await expect(admin.getByText("Saved", { exact: true })).toBeVisible();
  await admin.getByTestId("build").click();
  await expect(admin).toHaveURL(/\/outreach\/profile$/, { timeout: 60_000 });
  if (!(await admin.getByTestId("offer").inputValue())) await admin.getByTestId("offer").fill("Harrow Interiors fits out new shops and offices.");
  await admin.getByTestId("sender").fill("Sam Iyer");
  await admin.getByTestId("find-leads").click();
  await expect(admin.getByTestId("search-strip")).toContainText("Found 5 leads", { timeout: 60_000 });

  // Then the link. The password is shown once, and is not in the page after that.
  await admin.getByTestId("share").click();
  await expect(admin).toHaveURL(/\/outreach\/account#share$/);
  await shot(admin, "link-1-create");
  await admin.getByTestId("link-password").getByRole("textbox").fill("maple-river-42");
  await admin.getByRole("button", { name: "Create the link" }).click();
  await expect(admin.getByTestId("link-saved")).toHaveText("maple-river-42");
  await expect(admin.getByRole("button", { name: "Copy address and password" })).toBeFocused();
  await expect(admin.getByTestId("link-opened")).toContainText("has not opened it yet");
  const address = await admin.getByTestId("link-address").innerText();
  expect(address).toMatch(/^http:\/\/localhost:\d+\/outreach\/c\/harrow-interiors-[a-z2-9]{10}$/);
  await shot(admin, "link-2-made");
  await admin.reload();
  await expect(admin.getByTestId("link-address")).toHaveText(address);
  await expect(admin.getByTestId("client-link")).not.toContainText("maple-river-42");

  // An admin who opens it is told why it does not show the client's view.
  await admin.goto(address);
  await expect(admin.getByTestId("door-signed-in")).toContainText("private window");

  // The client, in a browser of their own.
  const context = await browser.newContext();
  const client = await context.newPage();
  await client.goto("/outreach");
  await expect(client).toHaveURL(/\/outreach\/sign-in$/);
  await client.goto(address);
  await expect(client.getByRole("heading", { name: "Leads for Harrow Interiors" })).toBeVisible();
  await shot(client, "link-3-door");
  await client.getByLabel("Password").fill("maple-river-43");
  await client.getByRole("button", { name: "Open the leads" }).click();
  await expect(client.getByTestId("door-problem")).toContainText("not right");
  await client.getByLabel("Password").fill("maple-river-42");
  await client.getByRole("button", { name: "Open the leads" }).click();
  await expect(client).toHaveURL(/\/outreach$/);

  // They see whose leads these are, and no way into the setup.
  await expect(client.getByTestId("visitor-header")).toContainText("Harrow Interiors");
  const cards = client.getByTestId("lead-card").filter({ visible: true });
  await expect(cards).toHaveCount(5);
  await expect(cards.getByTestId("lead-status").filter({ hasText: /^Review \d drafts?$/ })).toHaveCount(5, { timeout: 30_000 });
  await expect(client.getByRole("navigation", { name: "Main" })).toHaveCount(0);
  for (const id of ["workspace", "original-setup", "share", "connect-gmail"]) await expect(client.getByTestId(id)).toHaveCount(0);
  await expect(client.getByTestId("matched-on")).toContainText("Acme Burgers");
  await expect(client.getByTestId("matched-on").getByRole("link")).toHaveCount(0);
  await shot(client, "link-4-leads");

  // They can say what fits, approve and copy an email, and ask for a change to a draft.
  const card = cards.filter({ has: client.getByTestId("tab-email") }).first();
  await client.getByTestId("open-all").click();
  await expect(card).toBeVisible();
  await card.getByTestId("fit-good").click();
  await expect(card.getByTestId("fit-saved")).toBeVisible();
  await expect(client.locator('a[href="/outreach/warm"]')).toHaveCount(0);
  await card.getByTestId("tab-email").click();
  await expect(card.getByTestId("approve").filter({ visible: true })).toHaveText("Approve and copy");
  await shot(client, "link-5-lead", true);
  await card.getByTestId("approve").filter({ visible: true }).click();
  await expect(card.getByTestId("open-mail")).toBeVisible();
  await client.setViewportSize({ width: 390, height: 844 });
  await noSideways(client, 390);
  await shot(client, "link-6-phone");
  await client.setViewportSize({ width: 1280, height: 720 });

  // Everything else sends them away, and so do the addresses that answer without a page.
  for (const path of ["/outreach/start", "/outreach/profile", "/outreach/account", "/outreach/warm"]) {
    await client.goto(path);
    await expect(client, path).toHaveURL(/\/outreach\/sign-in$/);
  }
  for (const path of ["/setup", "/icp", "/voice", "/strategy", "/drafts", "/leads", "/dashboard", "/settings", "/connect", "/admin"]) {
    await client.goto(path);
    await expect(client, path).toHaveURL(/localhost:\d+\/(\?.*)?$/);
  }
  for (const path of ["/api/leads/export", "/api/google/connect?for=outreach"]) {
    const r = await client.request.get(path, { maxRedirects: 0 });
    expect(r.status() === 401 || [302, 303, 307].includes(r.status()), `${path} ${r.status()}`).toBe(true);
    expect(r.headers()["location"] ?? "", path).not.toContain("accounts.google.com");
  }
  const upload = await client.request.post("/api/setup/documents", { multipart: { file: { name: "a.txt", mimeType: "text/plain", buffer: Buffer.from("x") } }, maxRedirects: 0 });
  expect(upload.ok()).toBe(false);

  // A client can look for an email address too.
  await client.goto("/outreach");
  await client.getByTestId("open-all").click();
  const noEmail = cards.filter({ hasText: "Helio Health" }).first();
  await noEmail.getByTestId("tab-address").click();
  await noEmail.getByTestId("find-email").click();
  await expect(noEmail.getByTestId("email-status")).toContainText("No published address found");

  // A new password ends the visit at the next click. So does turning the link off.
  await admin.goto("/outreach/account");
  await expect(admin.getByTestId("link-opened")).toContainText("last opened it on");
  await admin.getByRole("button", { name: "New password" }).click();
  await expect(admin.getByTestId("link-password").getByRole("textbox")).toBeFocused();
  await admin.getByTestId("link-password").getByRole("textbox").fill("cedar-lake-77");
  await admin.getByRole("button", { name: "Save the new password" }).click();
  await expect(admin.getByTestId("link-saved")).toHaveText("cedar-lake-77");
  // The search for an email runs outside the page. It too sends the client back to their password.
  await noEmail.getByTestId("find-email").click();
  await expect(client).toHaveURL(address);
  await client.getByLabel("Password").fill("cedar-lake-77");
  await client.getByRole("button", { name: "Open the leads" }).click();
  await expect(client.getByTestId("lead-card").filter({ visible: true })).toHaveCount(5);

  // A second window of the admin sets another password. The first one no longer shows the old one as the client's.
  const second = await admin.context().newPage();
  await second.goto("/outreach/account");
  await second.getByRole("button", { name: "New password" }).click();
  await second.getByTestId("link-password").getByRole("textbox").fill("birch-hill-90");
  await second.getByRole("button", { name: "Save the new password" }).click();
  await expect(second.getByTestId("link-saved")).toHaveText("birch-hill-90");
  await second.close();
  await admin.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(admin.getByTestId("link-saved")).toContainText("Not shown again");

  // Between a phone and a full window the header has room for the way back and Share.
  for (const width of [1280, 1241, 1240, 1180, 1100, 1041, 900, 700]) {
    await admin.setViewportSize({ width, height: 800 });
    const [back, nav] = [await admin.getByRole("button", { name: "Back to my workspace" }).boundingBox(), await admin.getByRole("navigation", { name: "Main" }).boundingBox()];
    expect(back!.x + back!.width <= nav!.x + 8 || back!.y + back!.height <= nav!.y + 1, `${width}: ${JSON.stringify([back, nav])}`).toBe(true);
  }
  await admin.setViewportSize({ width: 1280, height: 720 });

  await admin.getByRole("button", { name: "Turn off", exact: true }).click();
  await expect(admin.getByRole("button", { name: "Turn off the link" })).toBeFocused();
  await admin.getByRole("button", { name: "Turn off the link" }).click();
  await expect(admin.getByRole("button", { name: "Create the link" })).toBeVisible();
  await client.goto("/outreach");
  await expect(client.getByRole("heading", { name: "This link does not work" })).toBeVisible();
  await expect(client.getByRole("link", { name: "Sign in with your own account" })).toHaveAttribute("href", "/outreach/sign-in");

  // Someone who has an account of their own in this browser signs out of it to use the link. Signing out also ends the visit.
  await admin.getByTestId("link-password").getByRole("textbox").fill("willow-park-31");
  await admin.getByRole("button", { name: "Create the link" }).click();
  await expect(admin.getByTestId("link-saved")).toHaveText("willow-park-31");
  const again = await admin.getByTestId("link-address").innerText();
  expect(again).not.toBe(address);
  const open = async () => {
    await client.getByLabel("Password").fill("willow-park-31");
    await client.getByRole("button", { name: "Open the leads" }).click();
    await expect(client.getByTestId("visitor-header")).toBeVisible();
  };
  await client.goto(again);
  await open();
  await client.goto("/outreach/sign-in");
  await client.getByLabel("Test email").fill("someone-else@example.com");
  await client.getByRole("button", { name: "Sign in as test user" }).click();
  await expect(client).not.toHaveURL(/sign-in/);
  await expect(client.getByTestId("visitor-header")).toHaveCount(0);
  for (const width of [644, 700, 768]) {
    await client.setViewportSize({ width, height: 800 });
    await noSideways(client, width);
  }
  await client.setViewportSize({ width: 1280, height: 720 });
  await client.goto(again);
  await expect(client.getByTestId("door-signed-in")).toContainText("someone-else@example.com");
  await shot(client, "link-7-own-account");
  await client.getByRole("button", { name: "Sign out and go on" }).click();
  await expect(client).toHaveURL(again);
  await expect(client.getByLabel("Password")).toBeVisible();
  await client.goto("/outreach");
  await expect(client).toHaveURL(/\/outreach\/sign-in$/);
  await client.goto(again);
  await open();
  await context.close();
});

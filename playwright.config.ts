import { defineConfig, devices } from "@playwright/test";

// E2E_PORT lets two checkouts run their browser tests side by side.
const PORT = Number(process.env.E2E_PORT ?? 3100);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: "off",
    ...devices["Desktop Chrome"],
    // Locally use the installed Google Chrome; CI installs Playwright's Chromium.
    channel: process.env.CI ? undefined : "chrome",
  },
  webServer: {
    command: `rm -rf .pglite-e2e && pnpm next dev --port ${PORT}`,
    url: `http://localhost:${PORT}`,
    timeout: 180_000,
    reuseExistingServer: false,
    env: {
      DATABASE_URL: "pglite://./.pglite-e2e",
      AUTH_SECRET: "e2e-secret-not-for-production-0123456789",
      AUTH_URL: `http://localhost:${PORT}`,
      AUTH_GOOGLE_ID: "e2e-google-id",
      AUTH_GOOGLE_SECRET: "e2e-google-secret",
      AUTH_TEST_LOGIN: "1",
      USE_FIXTURES: "1",
      ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
      // The second is for the client link test, whose clients would otherwise be in the list of the first.
      ADMIN_EMAILS: "admin@example.com,link-admin@example.com",
      // The existing flows set up their own workspace. user-view.spec.ts covers the user only role on its own path.
      SELF_SETUP: "1",
    },
  },
});

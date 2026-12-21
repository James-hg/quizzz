import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const PORT = Number(process.env.E2E_PORT ?? 3100);
const AI_PORT = PORT + 1;
const FAKE_MODEL_PORT = PORT + 2;
// The end-to-end run writes users and courses, so it uses the test database, never the dev one.
const databaseUrl = process.env.TEST_DATABASE_URL;
if (!databaseUrl) throw new Error("TEST_DATABASE_URL must be set for the end-to-end tests.");

// Locally the installed Chrome is used; CI installs Playwright's own Chromium.
const chrome = process.env.CI ? {} : { channel: "chrome" };

/** The production build, served with its own settings. Run `npm run build` first. */
const app = (port: number, env: Record<string, string>) => ({
  command: `npm run db:migrate && npm run start -- --port ${port}`,
  url: `http://localhost:${port}/api/health`,
  reuseExistingServer: false,
  env: {
    DATABASE_URL: databaseUrl,
    BETTER_AUTH_URL: `http://localhost:${port}`,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET ?? "e2e-only-secret-e2e-only-secret-e2e",
    STORAGE_DIR: "./storage/e2e",
    AUTH_DISABLED: "",
    AUTH_RATE_LIMIT_MAX: "1000",
    ...env,
  },
});

export default defineConfig({
  testDir: "./e2e",
  globalSetup: "./e2e/global-setup.ts",
  // Again afterwards, so a paused AI provider does not leak into the integration tests.
  globalTeardown: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [
    { name: "desktop", testIgnore: /ai\.spec/, use: { ...devices["Desktop Chrome"], ...chrome } },
    { name: "mobile", testMatch: /journeys\.spec/, use: { ...devices["Pixel 7"], ...chrome } },
    {
      name: "ai",
      testMatch: /ai\.spec/,
      use: { ...devices["Desktop Chrome"], ...chrome, baseURL: `http://localhost:${AI_PORT}` },
    },
  ],
  webServer: [
    app(PORT, { AI_PROVIDER: "disabled" }),
    // A second instance with AI on, talking to a stand-in model on this machine.
    app(AI_PORT, {
      AI_PROVIDER: "gemini",
      GEMINI_API_KEY: "e2e-not-a-real-key",
      GEMINI_BASE_URL: `http://127.0.0.1:${FAKE_MODEL_PORT}`,
    }),
    {
      command: `node e2e/fake-gemini.mjs ${FAKE_MODEL_PORT}`,
      url: `http://127.0.0.1:${FAKE_MODEL_PORT}/__health`,
      reuseExistingServer: false,
    },
  ],
});

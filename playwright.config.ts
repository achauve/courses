import { randomBytes } from "node:crypto";

import { defineConfig, devices } from "@playwright/test";

import { E2E_ENV } from "./e2e/auth-env";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  reporter: isCI ? [["github"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL,
    trace: "on-first-retry",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
    // The household uses iPhones: run the same tests on a phone-sized WebKit.
    {
      name: "mobile-safari",
      use: { ...devices["iPhone 15"] },
    },
  ],
  // E2E tests run against a fresh production build.
  webServer: {
    command: `pnpm build && pnpm start --port ${port}`,
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    // Sign-in with fake addresses; its emails stay in a local folder, where
    // the tests read them. A secret drawn for this run only.
    env: {
      ...(Object.fromEntries(
        Object.entries(process.env).filter(([, value]) => value !== undefined),
      ) as Record<string, string>),
      ...E2E_ENV,
      APP_URL: baseURL,
      AUTH_SECRET: randomBytes(32).toString("base64url"),
    },
  },
});

import { defineConfig, devices } from "@playwright/test";

import {
  E2E_ENV,
  SIGN_IN_SPECS,
  signedInDevice,
  type E2EBrowser,
} from "./e2e/auth-env";
import { leftToTheOther } from "./e2e/one-browser";
import { E2E_GLOBAL_TIMEOUT, E2E_MAX_FAILURES } from "./e2e/run-limits";

const port = Number(process.env.PORT ?? 3000);
const baseURL = `http://localhost:${port}`;
const isCI = Boolean(process.env.CI);

const BROWSERS: { name: E2EBrowser; device: (typeof devices)[string] }[] = [
  { name: "chromium", device: devices["Desktop Chrome"] },
  { name: "mobile-safari", device: devices["iPhone 15"] },
];

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  forbidOnly: isCI,
  retries: isCI ? 2 : 0,
  // A run that fails in bulk, or that drags on, ends by itself with its
  // report (e2e/run-limits.ts). Locally there is no limit.
  maxFailures: isCI ? E2E_MAX_FAILURES : 0,
  globalTimeout: isCI ? E2E_GLOBAL_TIMEOUT : 0,
  // On the CI the results are also written as JSON, which the workflow reads to
  // warn about a test that a retry saved (ticket #234).
  reporter: isCI
    ? [
        ["github"],
        ["html", { open: "never" }],
        ["json", { outputFile: "playwright-results.json" }],
      ]
    : "list",
  use: {
    baseURL,
    // The trace of every attempt that fails is kept, also when a retry then
    // passes and the job is green (ticket #234). With "on-first-retry" only
    // the retry was recorded, and the failure left nothing. Attempts that pass
    // leave no file.
    trace: "retain-on-failure",
  },
  // Each browser has three projects (ticket #116: the application opens
  // only on a device signed in):
  // - `<browser>-device` saves a device signed in (e2e/device.setup.ts);
  // - `<browser>` starts every test from it, with the sync cut off as if the
  //   network were down (e2e/fixtures.ts): no session, nothing shared on the
  //   server between tests, and a device that stays usable;
  // - `<browser>-sign-in` runs the tests that sign in for real, one at a
  //   time, so that the pace of sign-in requests is never reached (see
  //   e2e/auth.spec.ts).
  // The household uses iPhones: the same tests run on a phone-sized WebKit,
  // but those marked for one browser only (`onlyOn`, e2e/one-browser.ts).
  projects: BROWSERS.flatMap(({ name, device }) => [
    {
      name: `${name}-device`,
      testMatch: /device\.setup\.ts$/,
      grepInvert: leftToTheOther(name),
      use: { ...device },
    },
    {
      name,
      testIgnore: SIGN_IN_SPECS,
      grepInvert: leftToTheOther(name),
      dependencies: [`${name}-device`],
      use: { ...device, storageState: signedInDevice(name) },
    },
    {
      name: `${name}-sign-in`,
      testMatch: SIGN_IN_SPECS,
      grepInvert: leftToTheOther(name),
      workers: 1,
      use: { ...device },
    },
  ]),
  // E2E tests run against a fresh production build.
  webServer: {
    command: `pnpm build && pnpm start --port ${port}`,
    url: baseURL,
    reuseExistingServer: !isCI,
    timeout: 180_000,
    // Sign-in with fake addresses; its emails stay in a local folder, where
    // the tests read them. A secret drawn for this run only (E2E_ENV).
    env: {
      ...(Object.fromEntries(
        Object.entries(process.env).filter(([, value]) => value !== undefined),
      ) as Record<string, string>),
      ...E2E_ENV,
      APP_URL: baseURL,
    },
  },
});

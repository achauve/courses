import { defineConfig } from "@playwright/test";

/**
 * Every test written in this folder, with no filter: only listed, never run
 * with this file. scripts/e2e-browsers.test.mjs compares it with what the
 * projects of playwright.config.ts run, so that no test is lost between them.
 */
export default defineConfig({
  testDir: ".",
  testMatch: /\.(spec|test|setup)\.[cm]?[jt]sx?$/,
});

import type { TestDetails } from "@playwright/test";

import type { E2EBrowser } from "./auth-env";

/** The engine of the browser of each project (see playwright.config.ts). */
const ENGINES = { chromium: "chromium", "mobile-safari": "webkit" } as const;

type Engine = (typeof ENGINES)[E2EBrowser];

const tagOf = (engine: Engine) => `@only-${engine}`;

/**
 * Says, where a test is written, that it runs on one browser only, and why
 * (ticket #312): `test("…", onlyOn("webkit", "…"), async ({ page }) => …)`, or
 * the same on a `test.describe`. Without it, a test runs on both.
 *
 * The other browser does not have the test at all: it is not counted as
 * skipped. The only way to say it, so that a test skipped in a run is always
 * something to look at.
 */
export const onlyOn = (engine: Engine, reason: string): TestDetails => ({
  tag: tagOf(engine),
  annotation: { type: `only on ${engine}`, description: reason },
});

/** The tests the projects of this browser leave to the other one. */
export const leftToTheOther = (browser: E2EBrowser): RegExp[] =>
  Object.values(ENGINES)
    .filter((engine) => engine !== ENGINES[browser])
    .map((engine) => new RegExp(`${tagOf(engine)}\\b`));

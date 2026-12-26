import { expect, test, type Page } from "./fixtures";

import { visitAndWaitForServiceWorker } from "./service-worker";

// The Content-Security-Policy is sent in report-only mode (ticket #218): the
// browser applies nothing and fires a `securitypolicyviolation` event for what
// the policy would have refused. The screens must give none, online and
// offline (served from the cache of the service worker, with the header it was
// cached with).
const SCREENS = [
  "/",
  "/plats",
  "/plats/categories",
  "/courses",
  "/courses/magasins",
  "/courses/reguliers",
  "/historique",
  "/conflits",
  "/connexion",
];

type WithViolations = { __violations: string[] };

/** From now on, every violation of a page is written down, from its first script. */
async function recordViolations(page: Page) {
  await page.addInitScript(() => {
    const violations: string[] = [];
    (window as unknown as WithViolations).__violations = violations;
    document.addEventListener("securitypolicyviolation", (event) => {
      violations.push(
        `${event.disposition} ${event.effectiveDirective} ${event.blockedURI}`,
      );
    });
  });
}

const violations = (page: Page) =>
  page.evaluate(() => (window as unknown as WithViolations).__violations);

/**
 * Proves that the policy is on the page being read, and not only that nothing
 * was reported: `eval` is not allowed by the policy, so running it from a
 * script of the page is a violation (reported, not applied).
 */
async function probe(page: Page) {
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.textContent = "try { eval('1'); } catch (error) {}";
    document.head.append(script);
  });
  // Chromium and WebKit name the directive `script-src` or `script-src-elem`.
  await expect
    .poll(() => violations(page))
    .toEqual([expect.stringMatching(/^report script-src(-elem)? eval$/)]);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // Let the scripts that start with the page (shell, local database) run.
  await page.waitForLoadState("load");
  expect(await violations(page), path).toEqual([]);
}

test.describe("content security policy", () => {
  test("no screen breaks the policy, online", async ({ page }) => {
    await recordViolations(page);

    for (const path of SCREENS) await open(page, path);
    await probe(page);
  });

  test("no screen breaks the policy, offline, from the service worker", async ({
    page,
    context,
  }) => {
    await recordViolations(page);
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);

    for (const path of SCREENS) await open(page, path);
    await probe(page);
  });
});

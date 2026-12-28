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
  "/appareils",
  "/connexion",
];

const POLICY_HEADER = "content-security-policy-report-only";

declare global {
  interface Window {
    __reportViolation?: (violation: string) => void;
  }
}

/**
 * From now on, every violation of every page is written down, from its first
 * script. They are handed to this process as they happen (a binding that
 * survives navigations), so that reading them never races with a page that
 * is loading.
 */
async function recordViolations(page: Page): Promise<string[]> {
  const violations: string[] = [];
  await page.exposeFunction("__reportViolation", (violation: string) => {
    violations.push(violation);
  });
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) => {
      window.__reportViolation?.(
        `${event.disposition} ${event.effectiveDirective} ${event.blockedURI} from ${event.sourceFile}:${event.lineNumber}`,
      );
    });
  });
  return violations;
}

/**
 * Opens a screen as a full document load, and checks the two things that make
 * the policy a proof: the document that arrived carries it (also when the
 * service worker served it from its cache), and the page broke none of it.
 */
async function open(page: Page, path: string, violations: string[]) {
  const response = await page.goto(path);
  expect(response, `${path}: a response`).not.toBeNull();
  const policy = response?.headers()[POLICY_HEADER] ?? "";
  expect(policy, `${path}: the policy of the document`).toContain(
    "default-src 'self'",
  );
  await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
  // Let the scripts that start with the page (shell, local database) run.
  await page.waitForLoadState("load");
  expect(violations, path).toEqual([]);
}

test.describe("content security policy", () => {
  test("no screen breaks the policy, online", async ({ page }) => {
    const violations = await recordViolations(page);

    for (const path of SCREENS) await open(page, path, violations);
  });

  test("no screen breaks the policy, offline, from the service worker", async ({
    page,
    context,
  }) => {
    const violations = await recordViolations(page);
    await visitAndWaitForServiceWorker(page);
    await context.setOffline(true);

    for (const path of SCREENS) await open(page, path, violations);
  });
});

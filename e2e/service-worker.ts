import type { Page } from "@playwright/test";

/**
 * First visit: resolves once the service worker has precached the app and
 * controls the page. From then on, the app must not need the network.
 */
export async function visitAndWaitForServiceWorker(page: Page) {
  await waitForEarlierInstall(page);
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

/**
 * When a page of the test already registered the service worker (signing in
 * opens the app shell, which registers it), waits for it to be active before
 * the next page is loaded.
 *
 * A page loaded while the worker installs starts uncontrolled, and the worker
 * claims it on activation (`clientsClaim`). But WebKit can activate the worker
 * between the request of the page and the creation of its document: the claim
 * then misses the page, which stays uncontrolled until it is loaded again
 * (#133). A page loaded once the worker is active is controlled from the
 * start.
 *
 * `ready` never resolves without a registration: it is only awaited when
 * there is one. A blank page (no page of the app yet) has nothing to wait for.
 */
async function waitForEarlierInstall(page: Page) {
  if (!/^https?:/.test(page.url())) return;
  await page.evaluate(async () => {
    if (await navigator.serviceWorker.getRegistration()) {
      await navigator.serviceWorker.ready;
    }
  });
}

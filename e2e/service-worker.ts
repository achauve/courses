import type { Page } from "@playwright/test";

/**
 * First visit: resolves once the service worker has precached the app and
 * controls the page. From then on, the app must not need the network.
 */
export async function visitAndWaitForServiceWorker(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
}

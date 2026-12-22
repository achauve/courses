/**
 * What every test but the sign-in ones imports instead of
 * `@playwright/test`: the same, on a device signed in (see
 * e2e/device.setup.ts) whose sync is cut off as if the network were down.
 *
 * The application opens only on a device signed in (ticket #116). Signing
 * in for real in every test would reach the pace of sign-in requests, and
 * the tests would share their data on the server. A device signed in that
 * cannot reach the server is a state of its own, which never locks: it is
 * the one of a phone in a shop without network. The sync itself is tested
 * against the server by e2e/auth.spec.ts, e2e/lock.spec.ts and
 * src/lib/sync/two-devices.pgtest.ts.
 */
import { test as base } from "@playwright/test";

export * from "@playwright/test";

export const test = base.extend<{
  /** False: the sync reaches the server (a test about the routes). */
  cutSync: boolean;
  syncCutOff: void;
}>({
  cutSync: [true, { option: true }],
  syncCutOff: [
    async ({ context, cutSync }, use) => {
      // In the page, not with `context.route`: once the service worker
      // controls the page, WebKit sends its requests past the routes of
      // Playwright, and the first `401` would lock the device.
      if (cutSync) {
        await context.addInitScript(() => {
          const send = window.fetch.bind(window);
          window.fetch = (input, init) => {
            const url = input instanceof Request ? input.url : String(input);
            return new URL(url, location.href).pathname.startsWith("/api/sync/")
              ? Promise.reject(new TypeError("Failed to fetch"))
              : send(input, init);
          };
        });
      }
      await use();
    },
    { auto: true },
  ],
});

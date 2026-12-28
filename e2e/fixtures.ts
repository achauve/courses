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
 * against the server by e2e/auth.spec.ts, e2e/lock.spec.ts,
 * e2e/two-devices.spec.ts and src/lib/sync/two-devices.pgtest.ts.
 */
import { readFile } from "node:fs/promises";

import {
  test as base,
  type BrowserContext,
  type TestInfo,
} from "@playwright/test";

export * from "@playwright/test";

export const test = base.extend<{
  /** False: the sync reaches the server (a test about the routes). */
  cutSync: boolean;
  syncCutOff: void;
  deviceSaved: void;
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
  // Once per test, before any page of the application: what the application
  // does to the account during a test is never undone here.
  deviceSaved: [
    async ({ context, storageState, baseURL }, use, testInfo) => {
      const state = (
        typeof storageState === "string"
          ? JSON.parse(await readFile(storageState, "utf8"))
          : storageState
      ) as SavedState | undefined;
      // No device asked for (a test that starts signed out): nothing to check.
      const database = state?.origins
        ?.flatMap((origin) => origin.indexedDB ?? [])
        .find(({ name }) => name === "courses");
      if (database) await ensureSaved(context, baseURL!, database, testInfo);
      await use();
    },
    { auto: true },
  ],
});

/** The part of a saved state that is read here and by e2e/device.setup.ts. */
export interface SavedState {
  origins?: { indexedDB?: SavedDatabase[] }[];
}

interface SavedDatabase {
  name: string;
  stores: { name: string; records: { value?: unknown }[] }[];
}

/**
 * Makes sure that the device signed in is in the local database of a new
 * context (ticket #195). Playwright restores it row by row, then closes its
 * page without waiting for the end of the transaction: about once in 2,500
 * starts of Chromium, the tables are there and every row is lost. The
 * application then opens, rightly, on the sign-in page.
 *
 * Read from an empty page of the same origin, without a line of the
 * application. Rows written again are said in the report of the test.
 */
async function ensureSaved(
  context: BrowserContext,
  baseURL: string,
  database: SavedDatabase,
  testInfo: TestInfo,
) {
  const page = await context.newPage();
  await page.route("**/*", (route) =>
    route.fulfill({ contentType: "text/html", body: "<html></html>" }),
  );
  await page.goto(baseURL);
  const lost = await page.evaluate(async ({ name, stores }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name);
      // Never create an empty database, which the application would upgrade.
      request.onupgradeneeded = () => request.transaction?.abort();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(
      stores.map((store) => store.name),
      "readwrite",
    );
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const account = await new Promise((resolve, reject) => {
      const request = transaction.objectStore("meta").get("account");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    if (account === undefined) {
      for (const store of stores) {
        for (const { value } of store.records) {
          transaction.objectStore(store.name).put(value);
        }
      }
    }
    await done;
    db.close();
    return account === undefined;
  }, database);
  await page.close();
  if (!lost) return;
  const description =
    "Playwright had lost the device signed in: written again before the test (#195)";
  testInfo.annotations.push({ type: "warning", description });
  console.warn(`[warning] ${testInfo.titlePath.join(" › ")}: ${description}`);
}

import { readFile } from "node:fs/promises";

import { memberOf } from "./auth";
import { browserOf, signedInDevice } from "./auth-env";
import { expect, test as setup, type SavedState } from "./fixtures";

/**
 * A device signed in, as every test but the sign-in ones starts from: the
 * account of the member of this browser in the local database, written as
 * the sign-in page writes it. No session: the sync is cut off here as in the
 * tests (e2e/fixtures.ts), so the server never refuses one. Reaching the
 * server, the application would get a `401` and lock the device, sometimes
 * before it is saved: every test would then open on the sign-in page (#239).
 */
setup("a device signed in", async ({ page }, testInfo) => {
  const member = memberOf(testInfo);
  await page.goto("/connexion");
  // The sign-in page has opened the local database, every table created.
  await expect(page.getByLabel("Adresse e-mail")).toBeVisible();
  await page.evaluate(
    async (account) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("courses");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const transaction = db.transaction("meta", "readwrite");
      transaction.objectStore("meta").put({ key: "account", value: account });
      await new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
    },
    { email: member.email, displayName: member.displayName, signedIn: true },
  );
  // The application opens.
  await page.goto("/");
  await expect(page).toHaveURL("/");
  await expect(page.getByRole("navigation").first()).toBeVisible();
  const path = signedInDevice(browserOf(testInfo.project.name));
  await page.context().storageState({ path, indexedDB: true });
  // What the tests will start from: one failure here, which skips them,
  // rather than one for each of them.
  expect(
    lockOf(JSON.parse(await readFile(path, "utf8")) as SavedState),
    "The device saved for the tests must be open: signed in, not locked",
  ).toBe("open");
});

/** What a saved device opens on, by the rule of `readDeviceLock` (src). */
function lockOf(state: SavedState): string {
  const meta = new Map(
    state.origins
      ?.flatMap((origin) => origin.indexedDB ?? [])
      .find(({ name }) => name === "courses")
      ?.stores.find(({ name }) => name === "meta")
      ?.records.map(({ value }) => {
        const entry = value as { key: string; value: unknown };
        return [entry.key, entry.value];
      }),
  );
  if (meta.has("signedOut")) return "signedOut";
  if (!meta.has("account")) return "neverSignedIn";
  return meta.has("sessionRefused") ? "sessionRefused" : "open";
}

import { expect, test as setup } from "@playwright/test";

import { browserOf, signedInDevice } from "./auth-env";
import { memberOf } from "./auth";

/**
 * A device signed in, as every test but the sign-in ones starts from: the
 * account of the member of this browser in the local database, written as
 * the sign-in page writes it. No session: the tests cut the sync off
 * (e2e/fixtures.ts), so the server never refuses one.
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
  await page.context().storageState({
    path: signedInDevice(browserOf(testInfo.project.name)),
    indexedDB: true,
  });
});

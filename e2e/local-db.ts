import type { Page } from "@playwright/test";

import type { Dataset } from "../src/lib/model/schema";

/**
 * Writes rows straight into the local database of the page (IndexedDB), then
 * reloads it so that the app reads them. For data that no screen can enter
 * yet; the page must already show a screen of the app, which creates the
 * database.
 */
export async function fillLocalDb(page: Page, data: Dataset) {
  await page.waitForFunction(async () =>
    (await indexedDB.databases()).some(({ name }) => name === "courses"),
  );
  await page.evaluate(async (dataset) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      // No version: the database as the app created it.
      const request = indexedDB.open("courses");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const tables = Object.keys(dataset);
    const transaction = db.transaction(tables, "readwrite");
    for (const [table, rows] of Object.entries(dataset)) {
      for (const row of rows) transaction.objectStore(table).put(row);
    }
    await new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, data);
  await page.reload();
}

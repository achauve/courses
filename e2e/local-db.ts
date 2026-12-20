import { expect, type Page } from "@playwright/test";

import type { Dataset } from "../src/lib/model/schema";

/**
 * Writes rows straight into the local database of the page (IndexedDB), then
 * reloads it so that the app reads them. For data that no screen can enter
 * yet; the page must show a screen of the app, which creates the database.
 */
export async function fillLocalDb(page: Page, data: Dataset) {
  const tables = Object.keys(data);

  // Waits until the app has created the database with every table. The probe
  // never creates nor upgrades it: opened without a version before the app,
  // it would make an empty database the app then has to upgrade.
  await expect
    .poll(() => page.evaluate(isReady, tables), { timeout: 15_000 })
    .toBe(true);

  await page.evaluate(async (dataset) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("courses");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const transaction = db.transaction(Object.keys(dataset), "readwrite");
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

/** True once the database exists with every table in `names`. */
function isReady(names: string[]): Promise<boolean> {
  return new Promise((resolve) => {
    const request = indexedDB.open("courses");
    // No database yet: give up rather than create an empty one.
    request.onupgradeneeded = () => request.transaction?.abort();
    request.onerror = () => resolve(false);
    request.onblocked = () => resolve(false);
    request.onsuccess = () => {
      const db = request.result;
      const ready = names.every((name) => db.objectStoreNames.contains(name));
      db.close();
      resolve(ready);
    };
  });
}

/** What the local database of the page holds: rows by table, and `meta`. */
export function readLocalDb(page: Page): Promise<{
  counts: Record<string, number>;
  meta: { key: string; value: unknown }[];
}> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("courses");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const names = [...db.objectStoreNames];
    const transaction = db.transaction(names, "readonly");
    const all = <T>(request: IDBRequest<T>) =>
      new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    const counts = Object.fromEntries(
      await Promise.all(
        names.map(async (name) => [
          name,
          await all(transaction.objectStore(name).count()),
        ]),
      ),
    ) as Record<string, number>;
    const meta = (await all(transaction.objectStore("meta").getAll())) as {
      key: string;
      value: unknown;
    }[];
    db.close();
    return { counts, meta };
  });
}

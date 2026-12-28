import { expect, type Page } from "@playwright/test";

type Row = Record<string, unknown> & { deletedAt: string | null };

/** The rows of a table of the local database, the deleted ones included. */
export function readRows(page: Page, table: string): Promise<Row[]> {
  return page.evaluate(async (name) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("courses");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const rows = await new Promise<Row[]>((resolve, reject) => {
      const request = db.transaction(name).objectStore(name).getAll();
      request.onsuccess = () => resolve(request.result as Row[]);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return rows;
  }, table);
}

/**
 * Waits until the order of a list is written on the device. The screen shows
 * it as soon as a row is dropped, before it is written: a page reloaded in
 * between would show the previous one (#293).
 */
export async function expectOrderSaved(
  page: Page,
  table: "stores" | "regularItems",
  labels: string[],
) {
  await expect
    .poll(async () =>
      (await readRows(page, table))
        .filter((row) => row.deletedAt === null)
        .sort((a, b) => Number(a.position) - Number(b.position))
        .map((row) => row.label),
    )
    .toEqual(labels);
}

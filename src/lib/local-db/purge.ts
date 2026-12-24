/**
 * Signing out empties the device: the rows of every table, the queue of
 * mutations, the cursor, the device identifier, the account. What the
 * service worker cached stays: the files of the application hold no data.
 *
 * The emptying is one transaction over every store, which also leaves the
 * mark of a signed-out device (./meta). Every other transaction that writes
 * (a gesture, the answer to a push or a pull) covers the `meta` store and
 * begins by looking for that mark. IndexedDB runs transactions on the same
 * stores one after the other, in every tab and in the installed application
 * alike, so each of them either ran before the emptying, and is erased by
 * it, or runs after it, sees the mark and writes nothing.
 */
import { forgetMonitoring } from "@/lib/monitoring/identity";

import type { LocalDb } from "./db";
import { addInitialCategories } from "./init";
import { markSignedOut } from "./meta";

/**
 * Empties the device. `revocationPending` says whether the server is still
 * to be told: the device is emptied before, so that closing the page while
 * the server is asked never leaves the data behind.
 *
 * The database is emptied rather than deleted: deleting waits for every other
 * tab to close its connection, and a tab that writes in the meantime would
 * create it again, without the mark.
 */
export async function purgeDevice(
  db: LocalDb,
  { revocationPending }: { revocationPending: boolean },
): Promise<void> {
  await db.transaction("rw", db.tables, async () => {
    for (const table of db.tables) await table.clear();
    // The starting state of a new device, which needs no account.
    await addInitialCategories(db);
    await markSignedOut(db, { revocationPending });
  });
  // Sentry's identity and its queue of errors kept offline (ticket #204),
  // apart from the local database: not waited for, and never a failure.
  void forgetMonitoring();
}

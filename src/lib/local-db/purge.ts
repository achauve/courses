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
import {
  DeviceLockedError,
  markSignedOut,
  readSignedInAt,
  refuseIfLocked,
  type SignedOut,
} from "./meta";
import { countPendingChanges } from "./mutations";
import { forgetHouseholdData } from "./shared-reads";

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
  await db.transaction("rw", db.tables, () =>
    emptyDevice(db, { revocationPending }),
  );
  forgetHouseholdData(db);
  // Sentry's identity and its queue of errors kept offline (ticket #204),
  // apart from the local database: not waited for, and never a failure.
  void forgetMonitoring();
}

/**
 * Empties the device because its member disconnected it from another one
 * (ticket #220): the server said so, in the answer to a sync that spoke for
 * the sign-in of `signedInAt`. False, and nothing touched, when that no longer
 * holds: the device is locked already, or signed in again since.
 *
 * One transaction checks, counts what is lost, empties and leaves the mark:
 * no change can slip in between, and a page closed in the middle leaves the
 * device as it was. The server says it again at the next sync.
 */
export async function purgeDisconnectedDevice(
  db: LocalDb,
  signedInAt: string | null,
): Promise<boolean> {
  try {
    await db.transaction("rw", db.tables, async () => {
      await refuseIfLocked(db);
      if ((await readSignedInAt(db)) !== signedInAt) throw new SignedInAgain();
      await emptyDevice(db, {
        // The cookie is still there: the sign-in page has it erased.
        revocationPending: true,
        lostChanges: await countPendingChanges(db),
      });
    });
  } catch (error) {
    if (error instanceof DeviceLockedError || error instanceof SignedInAgain) {
      return false;
    }
    throw error;
  }
  forgetHouseholdData(db);
  void forgetMonitoring();
  return true;
}

class SignedInAgain extends Error {}

/** Runs inside a transaction over every table. */
async function emptyDevice(db: LocalDb, signedOut: SignedOut): Promise<void> {
  for (const table of db.tables) await table.clear();
  // The starting state of a new device, which needs no account.
  await addInitialCategories(db);
  await markSignedOut(db, signedOut);
}

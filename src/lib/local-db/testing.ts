/** Helpers shared by the tests of the local database. */
import type { Dataset } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import { createLocalDb, type LocalDb } from "./db";
import type { Account } from "./meta";
import type { Mutation } from "./mutations";
import { write, type WriteOptions } from "./write";

let counter = 0;

/** The account the test databases are signed in with. */
export const TEST_ACCOUNT: Account = {
  email: "camille@example.test",
  displayName: "Camille",
  signedIn: true,
};

/**
 * A fresh, empty local database with a name of its own. It is open (ticket
 * #116): signed in with `TEST_ACCOUNT`, so that it can be written. With
 * `signedIn: false`, a device that never signed in, which is locked.
 */
export function createTestDb({
  signedIn = true,
}: { signedIn?: boolean } = {}): LocalDb {
  const db = createLocalDb(`courses-test-${Date.now()}-${++counter}`);
  if (signedIn) {
    // When the database is created, before anything reads or writes it.
    db.on("populate", (transaction) => {
      void transaction
        .table("meta")
        .put({ key: "account", value: TEST_ACCOUNT });
    });
  }
  return db;
}

export async function readDataset(db: LocalDb): Promise<Dataset> {
  const entries = await Promise.all(
    TABLE_NAMES.map(async (table) => [table, await db.table(table).toArray()]),
  );
  return Object.fromEntries(entries) as Dataset;
}

/**
 * Applies mutations to a dataset the way the server will: this is what the
 * queue must be enough for. Returns the rows by identifier.
 */
export function replayMutations(
  initial: Dataset,
  mutations: Mutation[],
): Map<string, Record<string, unknown>> {
  const rows = new Map<string, Record<string, unknown>>();
  for (const table of TABLE_NAMES) {
    for (const row of initial[table]) rows.set(row.id, { ...row });
  }
  for (const mutation of mutations) {
    const row = rows.get(mutation.rowId);
    if (mutation.type === "create") {
      if (row !== undefined) throw new Error("created twice");
      rows.set(mutation.rowId, {
        id: mutation.rowId,
        deletedAt: null,
        conflictOf: null,
        conflictKind: null,
        conflictBy: null,
        conflictAt: null,
        ...mutation.fields,
      });
      continue;
    }
    if (row === undefined) throw new Error("mutation on an unknown row");
    if (mutation.type === "update") Object.assign(row, mutation.fields);
    else row.deletedAt = mutation.actedAt;
  }
  return rows;
}

/**
 * Merges a dish into another, as the screens will (ticket #275): the dish
 * names the one kept, then is deleted.
 */
export function mergeDish(
  db: LocalDb,
  dishId: string,
  keptId: string,
  options: WriteOptions = {},
): Promise<void> {
  return write(
    db,
    async (tx) => {
      await tx.update("dishes", dishId, { mergedInto: keptId });
      await tx.remove("dishes", dishId);
    },
    options,
  );
}

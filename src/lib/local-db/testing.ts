/** Helpers shared by the tests of the local database. */
import type { Dataset } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import { createLocalDb, type LocalDb } from "./db";
import type { Mutation } from "./mutations";

let counter = 0;

/** A fresh, empty local database with a name of its own. */
export function createTestDb(): LocalDb {
  return createLocalDb(`courses-test-${Date.now()}-${++counter}`);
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

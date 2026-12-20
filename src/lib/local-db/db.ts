/**
 * Local database of the device (IndexedDB through Dexie). The interface reads
 * and writes here only, through the hooks and the store of this folder
 * (see docs/data-model.md); the sync engine (#18) empties the queue of
 * mutations.
 *
 * Browser only: import it from client components.
 */
import Dexie, { type DexieOptions, type EntityTable } from "dexie";

import type { Rows } from "@/lib/model/schema";
import { dexieStores, type TableName } from "@/lib/model/tables";

import type { Mutation } from "./mutations";

export const LOCAL_DB_NAME = "courses";

/** Store of the queue of pending mutations. */
export const MUTATIONS_STORE = "mutations";

export type LocalDb = Dexie & {
  [Table in TableName]: EntityTable<Rows[Table], "id">;
} & {
  mutations: EntityTable<Mutation, "seq">;
};

export function createLocalDb(
  name = LOCAL_DB_NAME,
  options?: DexieOptions,
): LocalDb {
  const db = new Dexie(name, options) as LocalDb;
  // Version 1: one store per synchronised table, generated from the catalogue.
  db.version(1).stores(dexieStores());
  // Version 2: the queue of pending mutations. `seq` is assigned by IndexedDB
  // in increasing order: it is the order in which mutations must be sent.
  db.version(2).stores({
    [MUTATIONS_STORE]: "++seq, &id, rowId, batchId",
  });
  return db;
}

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
import { TABLE_NAMES, dexieStores, type TableName } from "@/lib/model/tables";

import type { MetaEntry } from "./meta";
import type { Mutation } from "./mutations";

export const LOCAL_DB_NAME = "courses";

/** Store of the queue of pending mutations. */
export const MUTATIONS_STORE = "mutations";

/** Store of what the device remembers about synchronisation. */
export const META_STORE = "meta";

export type LocalDb = Dexie & {
  [Table in TableName]: EntityTable<Rows[Table], "id">;
} & {
  mutations: EntityTable<Mutation, "seq">;
  meta: EntityTable<MetaEntry, "key">;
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
  // Version 3, for the sync engine: what the device remembers between two
  // syncs (its identifier, its cursor), and an index on the conflict mention.
  // Rows without a mention have no entry in that index: counting the
  // conflicts to sort does not read the tables.
  const stores = dexieStores();
  db.version(3)
    .stores({
      ...Object.fromEntries(
        TABLE_NAMES.map((table) => [table, `${stores[table]}, conflictKind`]),
      ),
      [META_STORE]: "key",
    })
    .upgrade((transaction) =>
      // Mutations queued before the engine existed: the device had received
      // nothing else than the rows themselves.
      transaction
        .table<Mutation>(MUTATIONS_STORE)
        .toCollection()
        .modify((mutation) => {
          mutation.knownVersion ??= mutation.baseVersion;
        }),
    );
  return db;
}

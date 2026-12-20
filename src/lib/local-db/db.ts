/**
 * Local database of the device (IndexedDB through Dexie). The interface reads
 * and writes here only; the sync engine (#18) will add its own stores (queue
 * of pending mutations, cursor) in a later schema version.
 *
 * Browser only: import it from client components.
 */
import Dexie, { type DexieOptions, type EntityTable } from "dexie";

import type { Rows } from "@/lib/model/schema";
import { dexieStores, type TableName } from "@/lib/model/tables";

export const LOCAL_DB_NAME = "courses";

export type LocalDb = Dexie & {
  [Table in TableName]: EntityTable<Rows[Table], "id">;
};

export function createLocalDb(
  name = LOCAL_DB_NAME,
  options?: DexieOptions,
): LocalDb {
  const db = new Dexie(name, options) as LocalDb;
  // Version 1: one store per synchronised table, generated from the catalogue.
  db.version(1).stores(dexieStores());
  return db;
}

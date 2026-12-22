import type { Dataset } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { refuseIfLocked } from "./meta";

/** Writes a dataset (for example the demo data) into the local database. */
export async function seedLocalDb(db: LocalDb, data: Dataset): Promise<void> {
  await db.transaction("rw", db.tables, async () => {
    // A locked device stays as it is until the next sign-in.
    await refuseIfLocked(db);
    for (const table of TABLE_NAMES) {
      await db.table(table).bulkPut(data[table]);
    }
  });
}

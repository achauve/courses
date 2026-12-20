import type { Dataset } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { refuseIfSignedOut } from "./meta";

/** Writes a dataset (for example the demo data) into the local database. */
export async function seedLocalDb(db: LocalDb, data: Dataset): Promise<void> {
  await db.transaction("rw", db.tables, async () => {
    // A device signed out stays empty until the next sign-in.
    await refuseIfSignedOut(db);
    for (const table of TABLE_NAMES) {
      await db.table(table).bulkPut(data[table]);
    }
  });
}

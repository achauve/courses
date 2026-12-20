import { createLocalDb, type LocalDb } from "./db";
import { installInitialData, loadDemoData } from "./init";

let instance: LocalDb | undefined;

/**
 * The local database of the application, created on first use. It opens
 * itself on the first read or write, and then adds the initial categories.
 *
 * Screens do not call this: they use the hooks and the store of ./hooks.
 */
export function getLocalDb(): LocalDb {
  if (instance === undefined) {
    const db = createLocalDb();
    installInitialData(db);
    // The server render of a client component passes here without IndexedDB.
    if (
      process.env.NODE_ENV === "development" &&
      typeof indexedDB !== "undefined"
    ) {
      loadDemoData(db).catch((error: unknown) => {
        console.error("Could not load the demo data", error);
      });
    }
    instance = db;
  }
  return instance;
}

import { createLocalDb, type LocalDb } from "./db";
import { installInitialData } from "./init";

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
    // Nothing else before the first sign-in (ticket #116): in development
    // too, the demo data comes from the server (`pnpm db:seed`) by sync.
    installInitialData(db);
    instance = db;
  }
  return instance;
}

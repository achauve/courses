import { getLocalDb } from "@/lib/local-db/instance";

import { createSyncEngine, type SyncEngine } from "./engine";

let instance: SyncEngine | undefined;

/**
 * The sync engine of the application, on its local database. Creating it
 * does nothing: it starts when the shell mounts (see ./hooks).
 */
export function getSyncEngine(): SyncEngine {
  instance ??= createSyncEngine({ db: getLocalDb() });
  return instance;
}

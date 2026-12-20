import { usePendingChangeCount } from "@/lib/local-db/hooks";

export const SYNC_STATUSES = ["synced", "syncing", "offline", "error"] as const;

export type SyncStatus = (typeof SYNC_STATUSES)[number];

/** What the shell shows about synchronisation. */
export interface SyncState {
  status: SyncStatus;
  /** Changes made on this device that the server does not have yet. */
  pendingCount: number;
}

// Placeholder: there is no sync engine yet, so the app always reports the
// nominal state. The sync engine (#18) will replace this constant.
const PLACEHOLDER_SYNC_STATUS: SyncStatus = "synced";

export function useSyncStatus(): SyncStatus {
  return PLACEHOLDER_SYNC_STATUS;
}

/**
 * Sync status and number of pending changes. The count is real: it is read
 * from the queue of mutations of the local database, and follows it.
 */
export function useSyncState(): SyncState {
  const status = useSyncStatus();
  const pendingCount = usePendingChangeCount() ?? 0;
  return { status, pendingCount };
}

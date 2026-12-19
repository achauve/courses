export const SYNC_STATUSES = ["synced", "syncing", "offline", "error"] as const;

export type SyncStatus = (typeof SYNC_STATUSES)[number];

// Placeholder: there is no sync engine yet, so the app always reports the
// nominal state. The sync engine will replace this constant.
const PLACEHOLDER_SYNC_STATUS: SyncStatus = "synced";

export function useSyncStatus(): SyncStatus {
  return PLACEHOLDER_SYNC_STATUS;
}

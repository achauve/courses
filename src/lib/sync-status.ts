import { useEffect } from "react";

import {
  useConflictKeys,
  usePendingChangeCount,
  useUnreadableRowCount,
} from "@/lib/local-db/hooks";
import {
  settleResolutions,
  usePendingResolutions,
} from "@/lib/pending-resolutions";
import type { SyncFailure, SyncStatus } from "@/lib/sync/engine";
import { useSyncEngineState } from "@/lib/sync/hooks";

export { SYNC_STATUSES } from "@/lib/sync/engine";
export type { SyncFailure, SyncStatus } from "@/lib/sync/engine";

/** What the shell shows about synchronisation. */
export interface SyncState {
  status: SyncStatus;
  /** Why the server refuses, when the status is "error". */
  failure: SyncFailure | null;
  /** Changes made on this device that the server does not have yet. */
  pendingCount: number;
  /** Rows received that this version of the application cannot read. */
  unreadableCount: number;
  /** Conflicts left to sort by the household, all screens together. */
  conflictCount: number;
}

/** Where the sync engine stands, followed live. */
export function useSyncStatus(): SyncStatus {
  return useSyncEngineState().status;
}

/**
 * The state of the sync engine, with what the local database knows: the
 * number of pending changes, read from the queue of mutations, and the
 * number of conflicts to sort. All of it follows the database live.
 */
export function useSyncState(): SyncState {
  const { status, failure } = useSyncEngineState();
  const pendingCount = usePendingChangeCount() ?? 0;
  const unreadableCount = useUnreadableRowCount() ?? 0;
  // A conflict whose choice is made is no longer counted: on screen, it is
  // already sorted, while its write waits for « Annuler » to go and until
  // the database shows it.
  const keys = useConflictKeys();
  const pending = usePendingResolutions();
  useEffect(() => {
    if (keys !== undefined) settleResolutions(keys);
  }, [keys]);
  const conflictCount = (keys ?? []).filter((key) => !pending.has(key)).length;
  return { status, failure, pendingCount, unreadableCount, conflictCount };
}

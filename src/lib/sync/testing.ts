/** Helpers of the tests that need a sync engine without a server. */
import {
  INITIAL_SYNC_STATE,
  type SyncEngine,
  type SyncEngineState,
} from "./engine";

/** An engine that does nothing and stays in the state it is given. */
export function idleSyncEngine(
  state: Partial<SyncEngineState> = {},
): SyncEngine {
  const current = { ...INITIAL_SYNC_STATE, ...state };
  return {
    getState: () => current,
    subscribe: () => () => {},
    sync: () => Promise.resolve(),
    start: () => () => {},
  };
}

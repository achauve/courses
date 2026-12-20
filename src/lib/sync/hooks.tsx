"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import {
  INITIAL_SYNC_STATE,
  type SyncEngine,
  type SyncEngineState,
} from "./engine";
import { getSyncEngine } from "./instance";

const SyncEngineContext = createContext<SyncEngine | null>(null);

/**
 * Replaces the sync engine for the components below. The application does
 * not need it; tests use it to choose the state the shell shows.
 */
export function SyncEngineProvider({
  engine,
  children,
}: {
  engine: SyncEngine;
  children: ReactNode;
}) {
  return <SyncEngineContext value={engine}>{children}</SyncEngineContext>;
}

function useSyncEngine(): SyncEngine {
  return useContext(SyncEngineContext) ?? getSyncEngine();
}

/** Where the sync stands, followed live. */
export function useSyncEngineState(): SyncEngineState {
  const engine = useSyncEngine();
  return useSyncExternalStore(
    engine.subscribe,
    engine.getState,
    () => INITIAL_SYNC_STATE,
  );
}

/**
 * Starts the sync engine for as long as the application is open: first sync,
 * then the triggers (network, foreground, writes, regular checks). Rendered
 * once, by the shell.
 */
export function SyncStarter() {
  const engine = useSyncEngine();
  useEffect(() => engine.start(), [engine]);
  return null;
}

/** Asks for a sync now, and gives its end (before signing out). */
export function useSyncAndWait(): () => Promise<void> {
  const engine = useSyncEngine();
  return useCallback(() => engine.sync(), [engine]);
}

/** Asks for a sync now, without waiting for it (after signing in, say). */
export function useSyncNow(): () => void {
  const engine = useSyncEngine();
  return useCallback(() => {
    void engine.sync();
  }, [engine]);
}

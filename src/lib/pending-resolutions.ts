/**
 * Conflicts whose choice is made but not written yet: the screen of the
 * conflicts writes a choice once its « Annuler » has gone (a mention, once
 * removed, cannot be put back). Meanwhile the counter of the shell already
 * leaves them out. Memory of this tab only: a choice not written is simply
 * a conflict still to sort.
 */
import { useSyncExternalStore } from "react";

const held = new Set<string>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of listeners) listener();
}

export function holdResolution(key: string): void {
  held.add(key);
  notify();
}

export function releaseResolution(key: string): void {
  if (held.delete(key)) notify();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Number of choices made and not written yet. */
export function usePendingResolutionCount(): number {
  return useSyncExternalStore(
    subscribe,
    () => held.size,
    () => 0,
  );
}

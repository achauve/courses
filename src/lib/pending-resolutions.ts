/**
 * Conflicts whose choice is made and not yet gone from the local database:
 * the screen of the conflicts writes a choice once its « Annuler » has gone
 * (a mention, once removed, cannot be put back), and the write takes a
 * moment to show in the live queries. Meanwhile the screen and the counter
 * of the shell already leave them out.
 *
 * A key leaves this set when the choice is undone or cannot be written, or
 * once the database no longer has the conflict (`settleResolutions`): never
 * as soon as the write starts, or the conflict would show again for an
 * instant. Memory of this tab only: a choice never written is simply a
 * conflict still to sort.
 */
import { useSyncExternalStore } from "react";

let held: ReadonlySet<string> = new Set();
const listeners = new Set<() => void>();

function set(next: ReadonlySet<string>) {
  held = next;
  for (const listener of listeners) listener();
}

export function holdResolution(key: string): void {
  if (!held.has(key)) set(new Set([...held, key]));
}

/** The choice is undone, or could not be written: the conflict is back. */
export function releaseResolution(key: string): void {
  if (held.has(key)) set(new Set([...held].filter((other) => other !== key)));
}

/** Forgets the choices whose conflict the database no longer has. */
export function settleResolutions(present: readonly string[]): void {
  const still = new Set(present);
  if ([...held].some((key) => !still.has(key))) {
    set(new Set([...held].filter((key) => still.has(key))));
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const NONE: ReadonlySet<string> = new Set();

/** The keys of the conflicts whose choice is made (`conflictKey`). */
export function usePendingResolutions(): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribe,
    () => held,
    () => NONE,
  );
}

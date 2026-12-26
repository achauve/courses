/**
 * What the screens read from the local database, read once for all of them
 * and kept in memory (ticket #238). A screen that opens shows at once what
 * was last read, instead of nothing while it reads the database again.
 *
 * The memory follows the database, it never replaces it:
 * - each value comes from a `liveQuery`, which runs again after any write to
 *   what it read: from this tab, from another one or from the sync engine;
 * - a value is kept only while its `liveQuery` runs. Both stop together, once
 *   no component listens to the database any more;
 * - nothing here writes.
 *
 * A locked device keeps none of the household's data here: see `SharedQuery`.
 */
import { liveQuery } from "dexie";

import type { LocalDb } from "./db";

/** A read shared by every component that asks for it, named by its key. */
export interface SharedQuery<Result> {
  /** Two queries with the same key must read the same thing. */
  key: string;
  run: (db: LocalDb) => Promise<Result>;
  /**
   * True when it gives data of the household, which a locked device must not
   * show: `run` then gives `undefined` on such a device, and the value kept is
   * dropped as soon as the device locks (`forgetHouseholdData`).
   */
  household: boolean;
}

export type SharedState<Result> =
  | { status: "waiting" }
  | { status: "read"; value: Result }
  | { status: "failed"; error: unknown };

/** Not read yet. One object, so that React sees no change between two reads. */
export const WAITING = { status: "waiting" } as const;

interface SharedRead {
  query: SharedQuery<unknown>;
  state: SharedState<unknown>;
  listeners: Set<() => void>;
  stop: () => void;
}

class SharedReads {
  private readonly reads = new Map<string, SharedRead>();
  private users = 0;

  constructor(private readonly db: LocalDb) {}

  /** The last value read, without reading anything. */
  peek<Result>({ key }: SharedQuery<Result>): SharedState<Result> {
    return (this.reads.get(key)?.state ?? WAITING) as SharedState<Result>;
  }

  /** Starts the read unless it runs already, and says when its value changes. */
  subscribe(query: SharedQuery<unknown>, listener: () => void): () => void {
    let read = this.reads.get(query.key);
    if (read === undefined) {
      read = {
        query,
        state: WAITING,
        listeners: new Set(),
        stop: () => {},
      };
      this.reads.set(query.key, read);
      this.start(read);
    }
    const { listeners } = read;
    // One entry per call: the same function may listen twice.
    const entry = () => listener();
    listeners.add(entry);
    const release = this.keep();
    return () => {
      listeners.delete(entry);
      // A read that failed is tried again by the next component.
      if (listeners.size === 0 && read.state.status === "failed") {
        read.stop();
        if (this.reads.get(query.key) === read) this.reads.delete(query.key);
      }
      release();
    };
  }

  /** Starts a read nobody listens to yet; it lasts as long as the others. */
  preload(query: SharedQuery<unknown>): void {
    this.subscribe(query, () => {})();
  }

  /** Keeps every read going, with its value, until the function given back. */
  keep(): () => void {
    this.users += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.users -= 1;
      // React stops listening for the screen it leaves just before it listens
      // for the next one: only stop when nobody came in between.
      queueMicrotask(() => {
        if (this.users === 0) this.stopAll();
      });
    };
  }

  /** Drops the household's data at once, then reads again what is listened to. */
  forgetHouseholdData(): void {
    for (const read of [...this.reads.values()]) {
      if (!read.query.household) continue;
      // Stopped first: an answer read before the lock is never received.
      read.stop();
      this.set(read, WAITING);
      this.start(read);
    }
  }

  private start(read: SharedRead): void {
    const subscription = liveQuery(() => read.query.run(this.db)).subscribe({
      next: (value) => this.set(read, { status: "read", value }),
      error: (error: unknown) => this.set(read, { status: "failed", error }),
    });
    read.stop = () => subscription.unsubscribe();
  }

  private set(read: SharedRead, state: SharedState<unknown>): void {
    read.state = state;
    for (const listener of [...read.listeners]) listener();
  }

  private stopAll(): void {
    for (const read of this.reads.values()) read.stop();
    this.reads.clear();
  }
}

const byDatabase = new WeakMap<LocalDb, SharedReads>();

export function sharedReadsOf(db: LocalDb): SharedReads {
  let reads = byDatabase.get(db);
  if (reads === undefined) {
    reads = new SharedReads(db);
    byDatabase.set(db, reads);
  }
  return reads;
}

/**
 * Called in the tab that locks the device, once the lock is written. The
 * other tabs drop the data when their `liveQuery` sees the lock.
 */
export function forgetHouseholdData(db: LocalDb): void {
  byDatabase.get(db)?.forgetHouseholdData();
}

/**
 * The sync engine of a device (ADR 0001, § 6.2): it sends the pending
 * mutations, in order, then asks the server what changed, and says where it
 * stands. The interface never waits for it: screens read and write the local
 * database only.
 *
 * A sync runs at launch, when the network comes back, when the application
 * comes back to the foreground, after every write, and at regular intervals
 * while the screen is visible. Nothing runs in the background: on an iPhone,
 * a web application cannot.
 */
import { liveQuery } from "dexie";
import type { z } from "zod";

import type { LocalDb } from "@/lib/local-db/db";
import {
  DeviceSignedOutError,
  readCursor,
  readReread,
  readDeviceId,
  readSignedOut,
} from "@/lib/local-db/meta";
import { listPendingMutations, type Mutation } from "@/lib/local-db/mutations";

import { applyPullResponse, applyPushResponse } from "./apply";
import {
  PUSH_BATCH_SIZE,
  SYNC_ERRORS,
  SYNC_PATHS,
  SYNC_SCHEMA_VERSION,
  pullResponseSchema,
  pushResponseSchema,
  type PushedMutation,
} from "./protocol";

/**
 * - "synced": the server has everything, and so does this device.
 * - "syncing": a sync is running.
 * - "offline": the server cannot be reached; changes wait on the device.
 * - "error": the server answered that it cannot sync.
 * - "signedOut": the server no longer recognises this device; changes wait
 *   until the user signs in again.
 */
export const SYNC_STATUSES = [
  "synced",
  "syncing",
  "offline",
  "error",
  "signedOut",
] as const;

export type SyncStatus = (typeof SYNC_STATUSES)[number];

/**
 * Why the server refuses, when the status is "error":
 * - "outdated": this version of the application is too old to sync;
 * - "server": anything else.
 */
export type SyncFailure = "outdated" | "server";

export interface SyncEngineState {
  status: SyncStatus;
  failure: SyncFailure | null;
  /** End of the last complete sync, on the clock of the device. */
  lastSyncedAt: string | null;
}

/** Before the first sync ends, nothing says that the device is up to date. */
export const INITIAL_SYNC_STATE: SyncEngineState = {
  status: "syncing",
  failure: null,
  lastSyncedAt: null,
};

export interface SyncEngineOptions {
  db: LocalDb;
  fetch?: typeof fetch;
  /** False when the device knows it has no network. */
  isOnline?: () => boolean;
  now?: () => Date;
  /** Time between two syncs while the screen is visible. */
  pollInterval?: number;
  /** Time left to a burst of writes before they are sent together. */
  writeDelay?: number;
}

export interface SyncEngine {
  getState: () => SyncEngineState;
  subscribe: (listener: () => void) => () => void;
  /**
   * Runs a sync and waits for it. If one is already running, another one
   * follows it, so that what was written meanwhile is sent too.
   */
  sync: () => Promise<void>;
  /** Installs the triggers and runs a first sync. Returns how to stop. */
  start: () => () => void;
}

export const DEFAULT_POLL_INTERVAL = 30_000;
export const DEFAULT_WRITE_DELAY = 800;

/** Lock shared by the tabs of the browser: one sync at a time per device. */
const SYNC_LOCK_NAME = "courses-sync";

/** A sync that stops, with the state it leaves. */
class SyncStop extends Error {
  constructor(
    readonly status: Exclude<SyncStatus, "synced" | "syncing">,
    readonly failure: SyncFailure | null = null,
  ) {
    super(`Sync stopped: ${status}`);
    this.name = "SyncStop";
  }
}

function toPushed(mutation: Mutation): PushedMutation {
  const { id, table, rowId, type, fields, baseVersion, knownVersion, actedAt } =
    mutation;
  return { id, table, rowId, type, fields, baseVersion, knownVersion, actedAt };
}

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { db } = options;
  const request = options.fetch ?? ((...args) => fetch(...args));
  const isOnline =
    options.isOnline ??
    (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const now = options.now ?? (() => new Date());
  const pollInterval = options.pollInterval ?? DEFAULT_POLL_INTERVAL;
  const writeDelay = options.writeDelay ?? DEFAULT_WRITE_DELAY;

  let state = INITIAL_SYNC_STATE;
  const listeners = new Set<() => void>();

  function setState(next: Partial<SyncEngineState>): void {
    const merged = { ...state, ...next };
    if (
      merged.status === state.status &&
      merged.failure === state.failure &&
      merged.lastSyncedAt === state.lastSyncedAt
    ) {
      return;
    }
    state = merged;
    for (const listener of listeners) listener();
  }

  async function post<Answer>(
    path: string,
    body: unknown,
    schema: z.ZodType<Answer>,
  ): Promise<Answer> {
    let response: Response;
    try {
      response = await request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        credentials: "same-origin",
      });
    } catch {
      // No answer at all: no network, or a server that cannot be reached.
      throw new SyncStop("offline");
    }
    if (response.status === 401) throw new SyncStop("signedOut");
    const payload: unknown = await response.json().catch(() => undefined);
    if (!response.ok) {
      const code = (payload as { error?: unknown } | undefined)?.error;
      throw new SyncStop(
        "error",
        code === SYNC_ERRORS.clientTooOld ? "outdated" : "server",
      );
    }
    const answer = schema.safeParse(payload);
    // An answer this version cannot read is not stored: the local database
    // only ever receives valid rows.
    if (!answer.success) throw new SyncStop("error", "server");
    return answer.data;
  }

  /** Sends the queue, oldest first, until it is empty. */
  async function push(): Promise<void> {
    const deviceId = await readDeviceId(db);
    for (;;) {
      const batch = await listPendingMutations(db, PUSH_BATCH_SIZE);
      if (batch.length === 0) return;
      const response = await post(
        SYNC_PATHS.push,
        {
          schemaVersion: SYNC_SCHEMA_VERSION,
          deviceId,
          mutations: batch.map(toPushed),
        },
        pushResponseSchema,
      );
      const processed = await applyPushResponse(db, batch, response);
      // A server that processes nothing would be asked forever.
      if (processed === 0) throw new SyncStop("error", "server");
    }
  }

  /** Reads what changed on the server, page by page. */
  async function pull(): Promise<void> {
    await reread();
    for (;;) {
      const cursor = await readCursor(db);
      const response = await post(
        SYNC_PATHS.pull,
        { schemaVersion: SYNC_SCHEMA_VERSION, cursor },
        pullResponseSchema,
      );
      await applyPullResponse(db, response);
      if (!response.hasMore || response.cursor <= cursor) return;
    }
  }

  /**
   * The full reading an upgrade of the local database asked for, from where
   * it stopped. The rows go in as any pull's; the cursor only moves forward.
   */
  async function reread(): Promise<void> {
    for (;;) {
      const position = await readReread(db);
      if (position === null) return;
      const response = await post(
        SYNC_PATHS.pull,
        { schemaVersion: SYNC_SCHEMA_VERSION, cursor: position },
        pullResponseSchema,
      );
      const done = !response.hasMore || response.cursor <= position;
      await applyPullResponse(db, response, {
        reread: done ? null : response.cursor,
      });
    }
  }

  /** One sync at a time on this device, whatever the number of tabs. */
  function exclusively(work: () => Promise<void>): Promise<void> {
    const locks =
      typeof navigator === "undefined" ? undefined : navigator.locks;
    if (locks === undefined) return work();
    return locks.request(SYNC_LOCK_NAME, work);
  }

  async function runOnce(): Promise<void> {
    // Signed out on this device: nothing is asked of the server until the
    // next sign-in, even if the cookie of the session still opens it.
    if ((await readSignedOut(db)) !== null) {
      setState({ status: "signedOut", failure: null });
      return;
    }
    if (!isOnline()) {
      setState({ status: "offline", failure: null });
      return;
    }
    // A check that finds nothing to send, from an up-to-date state, stays
    // silent: the indicator does not blink every thirty seconds.
    const quiet =
      state.status === "synced" && (await db.mutations.count()) === 0;
    if (!quiet) setState({ status: "syncing", failure: null });
    try {
      await exclusively(async () => {
        await push();
        await pull();
      });
      setState({
        status: "synced",
        failure: null,
        lastSyncedAt: now().toISOString(),
      });
    } catch (error) {
      // Signed out while syncing: the answer of the server was dropped.
      if (error instanceof DeviceSignedOutError) {
        setState({ status: "signedOut", failure: null });
        return;
      }
      if (!(error instanceof SyncStop)) {
        console.error("Sync failed", error);
        setState({ status: "error", failure: "server" });
        return;
      }
      // Whatever the reason, the queue is left as it is: nothing written on
      // this device is thrown away because a sync failed.
      setState({ status: error.status, failure: error.failure });
    }
  }

  let running: Promise<void> | null = null;
  let requestedAgain = false;

  function sync(): Promise<void> {
    if (running !== null) {
      requestedAgain = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          requestedAgain = false;
          await runOnce();
        } while (requestedAgain && state.status === "synced");
      } finally {
        running = null;
      }
    })();
    return running;
  }

  function start(): () => void {
    const stops: (() => void)[] = [];
    const listen = (
      target: EventTarget,
      type: string,
      listener: () => void,
    ) => {
      target.addEventListener(type, listener);
      stops.push(() => target.removeEventListener(type, listener));
    };

    // Regular checks, only while someone is looking: they bring what the
    // other member of the household changed, and stop when the application
    // is not used, so that nothing keeps the server awake.
    let timer: ReturnType<typeof setInterval> | undefined;
    const isVisible = () =>
      typeof document === "undefined" || document.visibilityState === "visible";
    const stopPolling = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const startPolling = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        // Only the user can end these two states: asking again changes
        // nothing. The other triggers still try.
        if (state.status === "signedOut" || state.failure === "outdated") {
          return;
        }
        void sync();
      }, pollInterval);
    };
    stops.push(stopPolling);

    if (typeof window !== "undefined") {
      listen(window, "online", () => void sync());
      listen(window, "offline", () =>
        setState({ status: "offline", failure: null }),
      );
      listen(document, "visibilitychange", () => {
        if (isVisible()) {
          startPolling();
          void sync();
        } else {
          stopPolling();
        }
      });
    }

    // After every write: the queue grew.
    let lastSeq = 0;
    let writeTimer: ReturnType<typeof setTimeout> | undefined;
    const queue = liveQuery(() => db.mutations.orderBy("seq").last()).subscribe(
      {
        next: (last) => {
          if (last === undefined || last.seq <= lastSeq) return;
          lastSeq = last.seq;
          clearTimeout(writeTimer);
          writeTimer = setTimeout(() => void sync(), writeDelay);
        },
        error: (error: unknown) => {
          console.error("Sync cannot watch the queue of mutations", error);
        },
      },
    );
    stops.push(() => {
      queue.unsubscribe();
      clearTimeout(writeTimer);
    });

    if (isVisible()) startPolling();
    void sync();

    return () => {
      for (const stop of stops) stop();
    };
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    sync,
    start,
  };
}

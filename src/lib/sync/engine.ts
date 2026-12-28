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
  DeviceLockedError,
  markSessionRefused,
  readDeviceId,
  readDeviceLock,
  readPullFrom,
  readSignedInAt,
  rereadUnreadableRows,
} from "@/lib/local-db/meta";
import { listPendingMutations, type Mutation } from "@/lib/local-db/mutations";
import { purgeDisconnectedDevice } from "@/lib/local-db/purge";
import { withoutUnsetLateColumns } from "@/lib/model/tables";

import { inNewTrace, reportIncident } from "@/lib/monitoring/identity";
import { displayHeader } from "@/lib/pwa/platform";

import { applyPullResponse, applyPushResponse } from "./apply";
import {
  PUSH_BATCH_SIZE,
  SYNC_ERRORS,
  SYNC_PATHS,
  SYNC_SCHEMA_VERSION,
  readRows,
  receivedPullSchema,
  receivedPushSchema,
  type PushedMutation,
  type UnreadableRow,
} from "./protocol";

/**
 * - "synced": the server has everything, and so does this device.
 * - "syncing": a sync is running.
 * - "offline": the server cannot be reached; changes wait on the device.
 * - "error": the server answered that it cannot sync.
 * - "locked": the device is locked (see `readDeviceLock`): never signed in,
 *   signed out, or its session refused by the server. Nothing is asked of
 *   the server until the next sign-in; the application shows the sign-in
 *   page only.
 */
export const SYNC_STATUSES = [
  "synced",
  "syncing",
  "offline",
  "error",
  "locked",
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
  /** Time left to the server to answer a request. */
  requestTimeout?: number;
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
/**
 * How long a request waits for the whole answer of the server before the
 * device gives up on it (ticket #322), as if there were no network: a phone may
 * show one where nothing gets through. Above the slowest sync that succeeded
 * in a week of production (27 s), and below the longest a route may run (60 s).
 */
export const SYNC_REQUEST_TIMEOUT = 30_000;

/** Lock shared by the tabs of the browser: one sync at a time per device. */
const SYNC_LOCK_NAME = "courses-sync";

/** A sync that stops, with the state it leaves. */
class SyncStop extends Error {
  constructor(
    readonly status: Exclude<SyncStatus, "synced" | "syncing" | "locked">,
    readonly failure: SyncFailure | null = null,
    /** Status of the answer that stopped it, when there was one. */
    readonly httpStatus?: number,
    /** Seconds the server asks to wait before the same call. */
    readonly retryAfter?: number,
    /** The device gave up on a request that had no answer in time. */
    readonly timedOut = false,
  ) {
    super(`Sync stopped: ${status}`);
    this.name = "SyncStop";
  }
}

/** The server of the application refused the session (`requireSession`). */
class SessionRefused extends Error {
  /** `wipe`: its member disconnected this device from another one. */
  constructor(readonly wipe: boolean) {
    super("Sync stopped: the session was refused");
    this.name = "SessionRefused";
  }
}

/**
 * What is sent of a mutation. A creation leaves out the columns added later
 * that it leaves at their added-later value (`withoutUnsetLateColumns`).
 */
function toPushed(mutation: Mutation): PushedMutation {
  const { id, table, rowId, type, baseVersion, knownVersion, actedAt } =
    mutation;
  const movedTo =
    mutation.movedTo === undefined ? {} : { movedTo: mutation.movedTo };
  const fields =
    type === "create"
      ? withoutUnsetLateColumns(table, mutation.fields)
      : mutation.fields;
  return {
    id,
    table,
    rowId,
    type,
    fields,
    baseVersion,
    knownVersion,
    actedAt,
    ...movedTo,
  };
}

/** Tells Sentry which column could not be read, and nothing of the row. */
function reportUnreadable(noted: UnreadableRow[]): void {
  for (const { table, column, version } of noted) {
    const where = column === "" ? table : `${table}.${column}`;
    reportIncident(`Sync: unreadable row, ${where}`, { row_version: version });
  }
}

/**
 * The next mutations to send, oldest first, `size` at most. The move of a meal
 * (`movedTo`, ticket #180) is not cut between two pushes, which the server
 * applies apart: the other device would see its dishes in both meals, and
 * could take them out of one while the move takes them out of the other. One
 * gesture gives one time to all its mutations. The push stops before a move
 * that does not fit; one it begins with leaves whole, even above `size`. Only
 * a move larger than the largest push is cut all the same.
 */
async function nextBatch(db: LocalDb, size: number): Promise<Mutation[]> {
  const pending = await listPendingMutations(db, 2 * PUSH_BATCH_SIZE);
  const batch = pending.slice(0, size);
  const { actedAt } = batch.at(-1) ?? {};
  if (pending[size]?.actedAt !== actedAt) return batch;
  const others = batch.findLastIndex((entry) => entry.actedAt !== actedAt) + 1;
  const after = pending.findIndex(
    (entry, index) => index >= size && entry.actedAt !== actedAt,
  );
  const gesture = pending.slice(others, after === -1 ? undefined : after);
  if (gesture.every((entry) => entry.movedTo === undefined)) return batch;
  return others > 0
    ? batch.slice(0, others)
    : gesture.slice(0, PUSH_BATCH_SIZE);
}

/**
 * Answers that may be about the size of a push: too large a body (413), a
 * failure or a limit of time reached while processing it (500, and 504 when
 * the host stopped the function). So may a push given up on for lack of an
 * answer (`timedOut`): on a slow network, a large one takes longer than the
 * device waits. A server that cannot be reached, or is not available at all
 * (503), says nothing of it.
 */
const TOO_MUCH_AT_ONCE = [413, 500, 504];

/** The longest a server can have a device wait: it counts by the minute. */
const MAX_RETRY_DELAY = 60_000;

export function createSyncEngine(options: SyncEngineOptions): SyncEngine {
  const { db } = options;
  const request = options.fetch ?? ((...args) => fetch(...args));
  const isOnline =
    options.isOnline ??
    (() => typeof navigator === "undefined" || navigator.onLine !== false);
  const now = options.now ?? (() => new Date());
  const pollInterval = options.pollInterval ?? DEFAULT_POLL_INTERVAL;
  const writeDelay = options.writeDelay ?? DEFAULT_WRITE_DELAY;
  const requestTimeout = options.requestTimeout ?? SYNC_REQUEST_TIMEOUT;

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

  /** The request that waits for its answer: one at a time. */
  let waiting: { since: number; giveUp: () => void } | null = null;

  /**
   * Asks the server, and reads its whole answer, for `requestTimeout` at most.
   * Past it, the request is given up on, and what may still come of it is never
   * read: an answer that arrives late changes nothing.
   */
  async function ask(
    path: string,
    body: unknown,
  ): Promise<{ response: Response; payload: unknown }> {
    const controller = new AbortController();
    const { signal } = controller;
    const givenUp = new Promise<never>((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
    // The name of the reason is how the trace of the request says it
    // (`src/lib/monitoring/browser.ts`).
    const giveUp = () =>
      controller.abort(new DOMException("No answer in time", "TimeoutError"));
    const timer = setTimeout(giveUp, requestTimeout);
    waiting = { since: Date.now(), giveUp };
    const receive = async () => {
      const response = await request(path, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...displayHeader() },
        body: JSON.stringify(body),
        cache: "no-store",
        credentials: "same-origin",
        signal,
      });
      const payload: unknown = await response.json().catch(() => undefined);
      return { response, payload };
    };
    try {
      return await Promise.race([receive(), givenUp]);
    } catch {
      // No answer at all: no network, a server that cannot be reached, or
      // that did not answer in time.
      throw new SyncStop("offline", null, undefined, undefined, signal.aborted);
    } finally {
      clearTimeout(timer);
      waiting = null;
    }
  }

  /**
   * Gives up on a request older than `requestTimeout`, by the clock of the
   * device. A phone that puts the page to sleep stops its timers, which may count
   * on from where they were when it wakes up. Returns whether there was one.
   */
  function giveUpIfLate(): boolean {
    if (waiting === null || Date.now() - waiting.since < requestTimeout) {
      return false;
    }
    waiting.giveUp();
    return true;
  }

  async function post<Answer>(
    path: string,
    body: unknown,
    schema: z.ZodType<Answer>,
  ): Promise<Answer> {
    const { response, payload } = await ask(path, body);
    const {
      error: code,
      wipe,
      retryAfter,
    } = (payload ?? {}) as {
      error?: unknown;
      wipe?: unknown;
      retryAfter?: unknown;
    };
    // Only the refusal of our own routes locks the device. A 401 of anything
    // else on the way (a proxy, the portal of a public network, a page of
    // the host) is a failure like any other: a device in a shop without a
    // real connection must stay usable.
    if (response.status === 401 && code === SYNC_ERRORS.unauthenticated) {
      // Only this exact value empties the device: anything else locks it.
      throw new SessionRefused(wipe === true);
    }
    if (!response.ok) {
      throw new SyncStop(
        "error",
        code === SYNC_ERRORS.clientTooOld ? "outdated" : "server",
        response.status,
        // Only when our own routes say so, as for a lock.
        code === SYNC_ERRORS.tooManyRequests && typeof retryAfter === "number"
          ? retryAfter
          : undefined,
      );
    }
    const answer = schema.safeParse(payload);
    // An answer this version cannot read is not stored. Its rows are read
    // one by one after it (`readRows`): the local database only ever receives
    // valid ones.
    if (!answer.success) throw new SyncStop("error", "server");
    return answer.data;
  }

  // How many mutations go in the next push. Halved when a push fails in a way
  // that may come from its size: sent again as it was, it could fail forever,
  // and hold back the whole queue. Doubled when one goes through.
  let batchSize = PUSH_BATCH_SIZE;

  /** Sends the queue, oldest first, until it is empty. */
  async function push(): Promise<void> {
    const deviceId = await readDeviceId(db);
    for (;;) {
      const batch = await nextBatch(db, batchSize);
      if (batch.length === 0) return;
      const response = await post(
        SYNC_PATHS.push,
        {
          schemaVersion: SYNC_SCHEMA_VERSION,
          deviceId,
          mutations: batch.map(toPushed),
        },
        receivedPushSchema,
      ).catch((error: unknown) => {
        const { httpStatus: status, timedOut = false } =
          error instanceof SyncStop ? error : {};
        if (
          timedOut ||
          (status !== undefined && TOO_MUCH_AT_ONCE.includes(status))
        ) {
          const sent = Math.min(batch.length, batchSize);
          batchSize = Math.max(1, Math.floor(sent / 2));
        }
        throw error;
      });
      batchSize = Math.min(PUSH_BATCH_SIZE, 2 * batchSize);
      const { rows, unreadable } = readRows(response.rows);
      const { processed, noted } = await applyPushResponse(
        db,
        batch,
        { ...response, rows },
        unreadable,
      );
      reportUnreadable(noted);
      // A server that processes nothing would be asked forever.
      if (processed === 0) throw new SyncStop("error", "server");
    }
  }

  // Once per launch, not per sync: a row that stays unreadable would be asked
  // for again and again.
  let reread = false;

  /** Reads what changed on the server, page by page. */
  async function pull(): Promise<void> {
    if (!reread) {
      await rereadUnreadableRows(db);
      reread = true;
    }
    for (;;) {
      const cursor = await readPullFrom(db);
      const response = await post(
        SYNC_PATHS.pull,
        { schemaVersion: SYNC_SCHEMA_VERSION, cursor },
        receivedPullSchema,
      );
      const { rows, unreadable } = readRows(response.rows);
      const page = { ...response, rows };
      reportUnreadable(await applyPullResponse(db, page, unreadable));
      if (!response.hasMore || response.cursor <= cursor) return;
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
    // Locked: nothing is asked of the server until the next sign-in, even
    // if the cookie of a signed-out device still opens its session.
    if ((await readDeviceLock(db)) !== "open") {
      setState({ status: "locked", failure: null });
      return;
    }
    // Which sign-in this sync speaks for: a refusal of the cookie of a
    // previous one does not lock the device again.
    const signedInAt = await readSignedInAt(db);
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
      // Locked while syncing: the answer of the server was dropped.
      if (error instanceof DeviceLockedError) {
        setState({ status: "locked", failure: null });
        return;
      }
      // The device locks; the queue and the data stay, nothing is erased,
      // unless its member disconnected it from another device (#220).
      if (error instanceof SessionRefused) {
        const marked = error.wipe
          ? await purgeDisconnectedDevice(db, signedInAt)
          : await markSessionRefused(db, signedInAt, now());
        // Not marked: locked meanwhile (another tab, signing out), or
        // signed in again, and the next sync uses the new session.
        const locked = marked || (await readDeviceLock(db)) !== "open";
        setState(
          locked
            ? { status: "locked", failure: null }
            : { status: "error", failure: "server" },
        );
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
      if (error.retryAfter !== undefined) syncAfter(error.retryAfter);
    }
  }

  const isVisible = () =>
    typeof document === "undefined" || document.visibilityState === "visible";

  // The device made more calls than the server takes in a minute: it goes on
  // by itself when it is told to, without waiting for a gesture. Only while
  // someone is looking, like the regular checks: the return to the foreground
  // syncs anyway.
  let started = false;
  let retryTimer: ReturnType<typeof setTimeout> | undefined;

  function syncAfter(seconds: number): void {
    clearTimeout(retryTimer);
    if (!started || !isVisible()) return;
    const delay = Math.min(MAX_RETRY_DELAY, Math.max(1, seconds) * 1000);
    retryTimer = setTimeout(() => void sync(), delay);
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
          // Every cycle is a trace of its own for Sentry (it only runs
          // `runOnce` when Sentry is not there).
          await inNewTrace(runOnce);
        } while (requestedAgain && state.status === "synced");
      } finally {
        running = null;
      }
    })();
    return running;
  }

  /** The application is looked at again: what has waited too long is left. */
  async function syncOnReturn(): Promise<void> {
    if (giveUpIfLate()) await running;
    await sync();
  }

  function start(): () => void {
    started = true;
    const stops: (() => void)[] = [
      () => {
        started = false;
        clearTimeout(retryTimer);
      },
    ];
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
    const stopPolling = () => {
      clearInterval(timer);
      timer = undefined;
    };
    const startPolling = () => {
      if (timer !== undefined) return;
      timer = setInterval(() => {
        // Only the user can end these two states: asking again changes
        // nothing. The other triggers still try.
        if (state.status === "locked" || state.failure === "outdated") {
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
          void syncOnReturn();
        } else {
          stopPolling();
          clearTimeout(retryTimer);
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

    // The device locks or opens again from another tab, or from the sign-in
    // page: a lock stops the syncs, an opening sends what waited.
    let lastLock: string | undefined;
    const lock = liveQuery(() => readDeviceLock(db)).subscribe({
      next: (current) => {
        const before = lastLock;
        lastLock = current;
        if (before === undefined || before === current) return;
        if (current === "open") void sync();
        else setState({ status: "locked", failure: null });
      },
      error: (error: unknown) => {
        console.error("Sync cannot watch the lock of the device", error);
      },
    });
    stops.push(() => lock.unsubscribe());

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

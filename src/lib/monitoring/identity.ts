/**
 * The link between the application and Sentry in the browser (ticket #204),
 * kept apart from Sentry itself so that it costs the first load nothing: the
 * code of Sentry arrives in a chunk of its own (`./browser`), only when the
 * environment gives a project address, and attaches itself here.
 *
 * Who is named is the first name of the account and a short identifier of the
 * device, only once a person is signed in, and never an address.
 * Signing out forgets both, and empties the queue of the errors kept while
 * offline (`purgeDevice` calls `forgetMonitoring`).
 */

/** The database of Sentry's offline queue: apart from the local database. */
export const OFFLINE_QUEUE_DB = "sentry-offline";
export const OFFLINE_QUEUE_STORE = "queue";

/** How long emptying the queue may take before it is left behind. */
const FORGET_TIMEOUT_MS = 3000;

export interface MonitoringIdentity {
  /** First name of the account. */
  member: string;
  /** Eight hexadecimal characters, from a hash of the identifier of the device. */
  device: string;
}

/** What the code of Sentry gives the application once it is loaded. */
export interface Monitor {
  identify(identity: MonitoringIdentity): void;
  forget(): void;
  /** Runs `work` in a trace of its own, until the promise it returns settles. */
  newTrace?<T>(work: () => Promise<T>): Promise<T>;
  /** Sends an incident that is no error of the code. */
  report?(incident: Incident): void;
}

/** What the application says of an incident: see `reportIncident`. */
export interface Incident {
  message: string;
  tags: Record<string, number>;
}

/** Incidents kept until the code of Sentry is loaded, at most. */
const MAX_WAITING = 20;

let monitor: Monitor | undefined;
let identity: MonitoringIdentity | undefined;
let waiting: Incident[] = [];
/** Goes up at every sign-out: what was made before it is not kept after it. */
let generation = 0;
/** When the page last forgot somebody (milliseconds since the epoch). */
let forgottenAt: number | undefined;

/** The number of sign-outs this page has seen. */
export function monitoringGeneration(): number {
  return generation;
}

/**
 * When this page last forgot somebody, if it did: a span that started
 * before was made for the person who left.
 */
export function lastForgetAt(): number | undefined {
  return forgottenAt;
}

/** Who is signed in on this device, or nobody. */
export function currentIdentity(): MonitoringIdentity | undefined {
  return identity;
}

/**
 * The sign-out this page is at, while somebody is signed in; `undefined`
 * while nobody is. A span or a log is marked with it when it is made, and
 * leaves only if it is still the one when the SDK sends it.
 */
export function telemetryGeneration(): number | undefined {
  return identity === undefined ? undefined : generation;
}

/** Whether the environment gives a project address: no address, no Sentry. */
export function monitoringEnabled(): boolean {
  return Boolean(process.env.NEXT_PUBLIC_SENTRY_DSN);
}

/** Called by the code of Sentry when it has started. */
export function attachMonitor(next: Monitor): void {
  monitor = next;
  if (identity !== undefined) {
    try {
      next.identify(identity);
    } catch {
      // Sentry never gets in the way of the application.
    }
  }
  const incidents = waiting;
  waiting = [];
  for (const incident of incidents) send(incident);
}

function send(incident: Incident): void {
  try {
    monitor?.report?.(incident);
  } catch {
    // Sentry never gets in the way of the application.
  }
}

/**
 * Tells Sentry of an incident the application goes on with. The message is a
 * sentence of the code, the same for the same cause: never a value the
 * household wrote, nor the identifier of a row. Kept until the code of Sentry
 * is loaded, and forgotten with the person who leaves.
 */
export function reportIncident(
  message: string,
  tags: Record<string, number> = {},
): void {
  if (monitor !== undefined) send({ message, tags });
  else if (monitoringEnabled() && waiting.length < MAX_WAITING) {
    waiting.push({ message, tags });
  }
}

/**
 * Runs `work` in a trace of its own: the calls it makes to our routes, and
 * the spans of the server that answer them, share a trace that nothing else
 * in the page shares. Without Sentry (no project address, chunk not loaded
 * yet, or a failure) it only runs `work`, exactly once, and changes nothing
 * of what `work` does or returns. The synchronisation goes through here, so
 * that it does not depend on Sentry.
 */
export async function inNewTrace<T>(work: () => Promise<T>): Promise<T> {
  let started = false;
  const run = () => {
    started = true;
    return work();
  };
  if (monitor?.newTrace === undefined) return run();
  try {
    // Awaited here, so that a promise of Sentry that fails is caught too.
    return await monitor.newTrace(run);
  } catch (error) {
    // Sentry failed before `work` ran: it runs without a trace of its own.
    if (started) throw error;
    return run();
  }
}

/** A person is signed in on this device. */
export function identifyMonitoring(next: MonitoringIdentity): void {
  // Somebody else, with no sign-out seen in between (a tab that was frozen
  // while another person signed in): what was made for the first one is
  // forgotten as if they had signed out.
  if (
    identity !== undefined &&
    (identity.member !== next.member || identity.device !== next.device)
  ) {
    forgetIdentity();
  }
  identity = next;
  try {
    monitor?.identify(next);
  } catch {
    // Sentry never gets in the way of the application.
  }
}

/** Eight hexadecimal characters of a hash: short, and not the identifier. */
export async function shortDeviceId(deviceId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`monitoring:${deviceId}`);
  const hash = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hash).slice(0, 4)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Empties the queue of Sentry. The store is cleared, not the database
 * deleted: Sentry's own connection stays open, and a deletion would wait for
 * it. A queue that does not exist is not created.
 */
function clearOfflineQueue(): Promise<void> {
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(OFFLINE_QUEUE_DB);
      request.onupgradeneeded = () => {
        // The database did not exist: there is nothing to empty, and it is
        // not to be created by a sign-out.
        request.transaction?.abort();
      };
      request.onerror = () => resolve();
      request.onblocked = () => resolve();
      request.onsuccess = () => {
        const database = request.result;
        try {
          if (!database.objectStoreNames.contains(OFFLINE_QUEUE_STORE)) {
            database.close();
            resolve();
            return;
          }
          const transaction = database.transaction(
            OFFLINE_QUEUE_STORE,
            "readwrite",
          );
          transaction.objectStore(OFFLINE_QUEUE_STORE).clear();
          const done = () => {
            database.close();
            resolve();
          };
          transaction.oncomplete = done;
          transaction.onerror = done;
          transaction.onabort = done;
        } catch {
          database.close();
          resolve();
        }
      };
    } catch {
      resolve();
    }
  });
}

/**
 * Forgets who was named, here: for a tab that sees another tab sign out (its
 * queue is the same, and was emptied there).
 */
export function forgetIdentity(): void {
  identity = undefined;
  waiting = [];
  generation += 1;
  forgottenAt = Date.now();
  try {
    monitor?.forget();
  } catch {
    // Sentry never gets in the way of the application.
  }
}

/**
 * Signing out: forgets who was named and empties the queue of the errors kept
 * offline. It never throws and never waits for more than a few seconds; the
 * caller does not need to wait for it at all.
 */
export async function forgetMonitoring(): Promise<void> {
  forgetIdentity();
  if (!monitoringEnabled()) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      clearOfflineQueue(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FORGET_TIMEOUT_MS);
      }),
    ]);
  } catch {
    // A queue that cannot be emptied never fails a sign-out.
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

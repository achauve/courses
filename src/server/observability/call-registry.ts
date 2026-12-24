/**
 * Who a call of the API is made by, for the spans of its trace (ticket #204,
 * traces and logs). `api-log` knows the name and the device of the person
 * once the guard has accepted the request; the code that sends the spans to
 * Sentry (`./sentry-spans`) runs in another bundle of Next.js and cannot read
 * that state. This registry is the way across: a few entries, kept on
 * `globalThis` (like `./failure-report`), by the identifier of the trace.
 *
 * It holds a first name and an eight-character identifier of a device, the
 * same two the log of the call already says, and nothing else. It never
 * throws.
 */

export interface CallIdentity {
  member?: string;
  device?: string;
}

interface Registry {
  /** The calls in progress and the last calls over, by trace. */
  identities: Map<string, CallIdentity>;
  /** How many calls of a trace have not answered yet. */
  open: Map<string, number>;
  /** Told when a call is identified or over. */
  listeners: Set<(traceId: string) => void>;
}

const KEY = Symbol.for("courses.callRegistry");

/** The calls kept, over or not: enough for the batch that is being sent. */
export const MAX_CALLS = 500;

function registry(): Registry {
  const holder = globalThis as { [KEY]?: Registry };
  holder[KEY] ??= {
    identities: new Map(),
    open: new Map(),
    listeners: new Set(),
  };
  return holder[KEY];
}

function tell(traceId: string): void {
  for (const listener of registry().listeners) {
    try {
      listener(traceId);
    } catch {
      // A listener never gets in the way of a call.
    }
  }
}

/** A call starts, in the trace of this identifier. */
export function beginCall(traceId: string): void {
  try {
    const { identities, open } = registry();
    // The calls of one page view share a trace: a call that starts while
    // another of the trace is still going keeps what that one learned.
    const going = open.get(traceId) ?? 0;
    open.set(traceId, going + 1);
    if (going === 0 || !identities.has(traceId)) identities.set(traceId, {});
    while (identities.size > MAX_CALLS) {
      const oldest = identities.keys().next().value;
      if (oldest === undefined) break;
      identities.delete(oldest);
      open.delete(oldest);
    }
  } catch {
    // Never a reason to fail.
  }
}

/** What the guard says of the person. A call that is not registered is ignored. */
export function identifyCall(traceId: string, who: CallIdentity): void {
  try {
    const known = registry().identities.get(traceId);
    if (known === undefined) return;
    if (who.member !== undefined) known.member = who.member;
    if (who.device !== undefined) known.device = who.device;
    tell(traceId);
  } catch {
    // Never a reason to fail.
  }
}

/** The call has answered: its spans may all go. The identity stays a while. */
export function endCall(traceId: string): void {
  try {
    const { open } = registry();
    const going = (open.get(traceId) ?? 0) - 1;
    if (going > 0) open.set(traceId, going);
    else open.delete(traceId);
    tell(traceId);
  } catch {
    // Never a reason to fail.
  }
}

/** Who made the call, when it is known. */
export function identityOf(traceId: string): CallIdentity | undefined {
  try {
    return registry().identities.get(traceId);
  } catch {
    return undefined;
  }
}

/** Whether the call is still going and does not yet know who made it. */
export function awaitsIdentity(traceId: string): boolean {
  try {
    const { identities, open } = registry();
    if ((open.get(traceId) ?? 0) === 0) return false;
    const known = identities.get(traceId);
    return known?.member === undefined && known?.device === undefined;
  } catch {
    return false;
  }
}

/** Tells `listener` when a call is identified or over. Returns how to stop. */
export function onCallChange(listener: (traceId: string) => void): () => void {
  const { listeners } = registry();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

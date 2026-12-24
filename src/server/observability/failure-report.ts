/**
 * Where the failures of the API go besides the log (ticket #204): to Sentry,
 * when the environment gives a project address. The code of Sentry registers
 * itself here (`./sentry-server`); without it, nothing is reported and nothing
 * is loaded.
 *
 * One entry point for the five routes: `api-log` calls `reportFailure` for a
 * call that failed, with what the line of the log says of it, never with the
 * request or a response. The error itself is handed over, for its stack: what
 * is made of it is the reporter's to decide, and it never reads the message.
 */
import type { ErrorInfo } from "./error-info";

export interface FailureReport {
  /** The route of the call that failed. */
  route?: string;
  /** First name of the person, as their account gives it. */
  member?: string;
  /** Eight hexadecimal characters of a keyed hash of the session. */
  device?: string;
  /** A fixed sentence of the code, never built from data. */
  msg: string;
  /** Where the error comes from, as the log says it. */
  info: ErrorInfo;
  /** The error as it was raised: only its stack may be used. */
  error: unknown;
}

export type FailureReporter = (report: FailureReport) => void;

/**
 * Kept on `globalThis`, not in a variable of this module: Next.js bundles
 * `src/instrumentation.ts` (which starts Sentry and registers the reporter)
 * and each route separately, so that each has its own copy of this module. A
 * variable would be set in one copy and read in another, and nothing would
 * ever be reported (seen on the production build; the unit tests have a
 * single copy and cannot see it).
 */
const REPORTER_KEY = Symbol.for("courses.failureReporter");

type WithReporter = { [REPORTER_KEY]?: FailureReporter };

/** Registers where failures go; without argument, nowhere. */
export function setFailureReporter(next?: FailureReporter): void {
  (globalThis as WithReporter)[REPORTER_KEY] = next;
}

/** Reports a failure. Never throws, never waits. */
export function reportFailure(report: FailureReport): void {
  try {
    (globalThis as WithReporter)[REPORTER_KEY]?.(report);
  } catch {
    // Reporting a failure is never a reason to fail.
  }
}

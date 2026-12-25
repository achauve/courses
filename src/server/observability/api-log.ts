/**
 * One line of log, and one span of trace, for each call of the routes of
 * the API (ticket #200).
 *
 * What may be written is decided here, not by the routes: a line is built from
 * a closed list of fields, numbers and short names, and never from the
 * request or from a response. An address, a token, a code, a secret, and
 * anything the household wrote (a dish, an item, a store, a note) have no
 * field to go in. The person is named by the first name their account gives.
 *
 * Writing the line, and the span, never changes an answer and never fails a
 * call: whatever goes wrong here is swallowed. Server side only.
 */
import { AsyncLocalStorage } from "node:async_hooks";

import {
  SpanStatusCode,
  context,
  isSpanContextValid,
  trace,
  type Span,
  type Tracer,
} from "@opentelemetry/api";

import { beginCall, endCall, identifyCall } from "./call-registry";
import { describeError, type ErrorInfo } from "./error-info";
import { reportFailure } from "./failure-report";
import { COLUMN_NAMES, reportLog } from "./log-report";

export type ApiRoute =
  | "sync/push"
  | "sync/pull"
  | "auth/request"
  | "auth/verify"
  | "auth/logout"
  | "auth/devices"
  | "auth/disconnect";

/** How a sign-in call ended, by category: never an address nor a code. */
export type SignInResult =
  | "sent"
  | "not_sent"
  | "throttled"
  | "accepted"
  | "refused"
  | "too_many_attempts"
  | "expired"
  | "other_account"
  | "invalid";

/** The facts a route may add to its line. Numbers and short names only. */
export interface ApiFacts {
  /** First name of the person, as their account gives it. */
  member?: string;
  /** Eight hexadecimal characters of a keyed hash of the session. */
  device?: string;
  /** Version of the protocol of the phone. */
  schema?: number;
  /** Push: mutations received, and what became of them. */
  received?: number;
  applied?: number;
  conflicts?: number;
  rejected?: number;
  /**
   * Push: the columns of the copies of a state the server gave up, as
   * `table.column` separated by commas. Names of the catalogue only.
   */
  leftOut?: string;
  /** Pull: rows sent back, the cursor asked for and the one sent back. */
  rows?: number;
  from?: number;
  to?: number;
  more?: boolean;
  /** Sign-in. */
  result?: SignInResult;
}

type Level = "info" | "warn" | "error";

interface Failure {
  /** A fixed sentence of the code, never built from data. */
  msg: string;
  info: ErrorInfo;
  /** The error as raised, for Sentry's stack only (see ./failure-report). */
  error: unknown;
}

interface CallState {
  route: ApiRoute;
  facts: ApiFacts;
  failure?: Failure;
  span?: Span;
}

const storage = new AsyncLocalStorage<CallState>();

/** Where lines go; replaced by a test, which then gets them in any case. */
export type LogSink = (level: Level, line: string) => void;

let sink: LogSink | undefined;

/** Gives the lines to a function; without argument, back to the console. */
export function setLogSink(next?: LogSink): void {
  sink = next;
}

/** Nothing is written by the tests (Vitest, Playwright's server aside). */
function write(level: Level, line: string): void {
  try {
    if (sink !== undefined) {
      sink(level, line);
      return;
    }
    if (process.env.NODE_ENV === "test") return;
    if (level === "error") console.error(line);
    else if (level === "warn") console.warn(line);
    else console.log(line);
  } catch {
    // A log that cannot be written is not worth a failed call.
  }
}

/** The trace of a span, when there is a real one (a provider is registered). */
function traceIdOf(span: Span | undefined): string | undefined {
  try {
    const spanContext = span?.spanContext();
    return spanContext !== undefined && isSpanContextValid(spanContext)
      ? spanContext.traceId
      : undefined;
  } catch {
    return undefined;
  }
}

function tracer(): Tracer {
  return trace.getTracer("courses");
}

/** Texts are short and without control characters: a name, a hash, a category. */
function shortText(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 80);
}

function count(value: number | undefined): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

/** Names of columns, `table.column`: anything else is not written. */
function columnNames(value: string | undefined): string | undefined {
  return value !== undefined && COLUMN_NAMES.test(value) ? value : undefined;
}

/** The facts in a fixed order, those that hold a usable value only. */
function factsEntries(facts: ApiFacts): [string, string | number | boolean][] {
  const entries: [string, string | number | boolean | undefined][] = [
    [
      "member",
      facts.member === undefined ? undefined : shortText(facts.member),
    ],
    [
      "device",
      facts.device === undefined ? undefined : shortText(facts.device),
    ],
    ["schema", count(facts.schema)],
    ["received", count(facts.received)],
    ["applied", count(facts.applied)],
    ["conflicts", count(facts.conflicts)],
    ["rejected", count(facts.rejected)],
    ["leftOut", columnNames(facts.leftOut)],
    ["rows", count(facts.rows)],
    ["from", count(facts.from)],
    ["to", count(facts.to)],
    ["more", typeof facts.more === "boolean" ? facts.more : undefined],
    ["result", facts.result],
  ];
  return entries.filter(
    (entry): entry is [string, string | number | boolean] =>
      entry[1] !== undefined,
  );
}

export function levelOf(status: number, failed: boolean): Level {
  if (failed || status >= 500) return "error";
  return status >= 400 ? "warn" : "info";
}

/** The line of a call, as an object: the order of the keys is the order read. */
export function buildLine(
  state: CallState,
  status: number,
  milliseconds: number,
): Record<string, unknown> {
  const usual = levelOf(status, state.failure !== undefined);
  // The call succeeded, but not whole: to be looked at.
  const level =
    usual === "info" && state.facts.leftOut !== undefined ? "warn" : usual;
  const line: Record<string, unknown> = {
    level,
    event: "api",
    route: state.route,
    status,
    ms: Math.round(milliseconds),
  };
  for (const [key, value] of factsEntries(state.facts)) line[key] = value;
  if (state.failure !== undefined) {
    line.msg = state.failure.msg;
    Object.assign(line, state.failure.info);
  }
  return line;
}

/** Adds what a route knows of the call. A call outside a route is ignored. */
export function note(facts: ApiFacts): void {
  try {
    const state = storage.getStore();
    if (state === undefined) return;
    Object.assign(state.facts, facts);
    if (facts.member !== undefined) {
      state.span?.setAttribute("app.member", shortText(facts.member));
    }
    if (facts.device !== undefined) {
      state.span?.setAttribute("app.device", shortText(facts.device));
    }
    const traceId = traceIdOf(state.span);
    if (traceId !== undefined) {
      identifyCall(traceId, {
        member:
          facts.member === undefined ? undefined : shortText(facts.member),
        device:
          facts.device === undefined ? undefined : shortText(facts.device),
      });
    }
  } catch {
    // Never a reason to fail.
  }
}

/**
 * Writes at once a failure that belongs to no call: a connection of the pool
 * that fails while idle, a task that runs after the answer. Never put in the
 * state of a call, even when it runs in the context of one that is over (the
 * events of a socket run in the context where the socket was opened).
 *
 * It stays in the log and does not go to Sentry (ticket #204 asks for the
 * errors of the five routes): a database that falls asleep fails its idle
 * connections again and again, and would eat the quota.
 */
export function logFailure(msg: string, error: unknown): void {
  try {
    const info = describeError(error);
    write(
      "error",
      JSON.stringify({ level: "error", event: "error", msg, ...info }),
    );
  } catch {
    // Never a reason to fail.
  }
}

/**
 * Records that the call failed, with a fixed sentence and where the error
 * comes from (never what it says). Written with the line of the call; with no
 * call, written at once.
 */
export function noteFailure(msg: string, error: unknown): void {
  try {
    const state = storage.getStore();
    if (state === undefined) {
      logFailure(msg, error);
      return;
    }
    state.failure = { msg, info: describeError(error), error };
  } catch {
    // Never a reason to fail.
  }
}

function startSpan(route: ApiRoute): Span | undefined {
  try {
    const span = tracer().startSpan(`api ${route}`);
    span.setAttribute("app.route", route);
    return span;
  } catch {
    return undefined;
  }
}

function finish(
  state: CallState,
  status: number,
  startedAt: number,
  thrown?: unknown,
): void {
  try {
    if (thrown !== undefined && state.failure === undefined) {
      state.failure = {
        msg: "The route failed",
        info: describeError(thrown),
        error: thrown,
      };
    }
    const line = buildLine(state, status, performance.now() - startedAt);
    write(line.level as Level, JSON.stringify(line));
    const span = state.span;
    // What goes to Sentry is made inside the span of the call, so that the
    // error and the log are on the trace of the spans (see `sentry-server`).
    const toSentry = () => {
      if (state.failure !== undefined) {
        reportFailure({
          route: state.route,
          member: state.facts.member,
          device: state.facts.device,
          msg: state.failure.msg,
          info: state.failure.info,
          error: state.failure.error,
        });
      }
      reportLog(line);
    };
    if (span === undefined) toSentry();
    else context.with(trace.setSpan(context.active(), span), toSentry);
    if (span !== undefined) {
      span.setAttribute("http.response.status_code", status);
      if (state.facts.result !== undefined) {
        span.setAttribute("app.result", state.facts.result);
      }
      if (state.failure !== undefined || status >= 500) {
        span.setStatus({ code: SpanStatusCode.ERROR });
        if (state.failure !== undefined) {
          span.setAttribute("error.type", state.failure.info.error);
        }
      }
      span.end();
    }
  } catch {
    // Never a reason to fail.
  }
}

/**
 * Wraps a route: the same function of a request, the same answer, and a line
 * of log and a span for the call. Nothing of the request is read here.
 */
export function withApiLog(
  route: ApiRoute,
  handler: (request: Request) => Promise<Response>,
): (request: Request) => Promise<Response> {
  return async (request) => {
    const startedAt = performance.now();
    const state: CallState = { route, facts: {} };
    state.span = startSpan(route);
    const traceId = traceIdOf(state.span);
    if (traceId !== undefined) beginCall(traceId);
    const run = () => storage.run(state, () => handler(request));
    let response: Response;
    try {
      response =
        state.span === undefined
          ? await run()
          : await context.with(
              trace.setSpan(context.active(), state.span),
              run,
            );
    } catch (error) {
      finish(state, 500, startedAt, error);
      if (traceId !== undefined) endCall(traceId);
      throw error;
    }
    finish(state, response.status, startedAt);
    if (traceId !== undefined) endCall(traceId);
    return response;
  };
}

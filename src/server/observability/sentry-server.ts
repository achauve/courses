/**
 * Sentry on the server (ticket #204). Loaded by `src/instrumentation.ts`,
 * after OpenTelemetry's registration, and only when the environment gives a
 * project address (`NEXT_PUBLIC_SENTRY_DSN`): without it this file is never
 * imported and nothing is sent.
 *
 * What it does, and what it does not:
 * - it does not touch OpenTelemetry: `enableOpenTelemetrySetup: false` keeps
 *   Sentry from registering a tracer provider of its own, so the traces of
 *   Vercel (ticket #200) stay those of `@vercel/otel`;
 * - it wraps nothing: no automatic instrumentation of the routes, of the
 *   server components or of the proxy, and no `onRequestError` hook. The only
 *   way an error reaches Sentry is `reportServerFailure`, called by
 *   `api-log` for the five routes, next to the line of the log;
 * - an event is built from what the log may say (`describeError`), with the
 *   stack of the error and never its message, then rebuilt once more by
 *   `scrubServerEvent` before it leaves.
 *
 * Whatever fails here is swallowed: Sentry never changes an answer.
 */
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

import { REPORTED_TAG, scrubServerEvent } from "@/lib/monitoring/scrub";

import { stackFrameLines } from "./error-info";
import { setFailureReporter, type FailureReport } from "./failure-report";

/**
 * The integrations kept among the defaults: they only group and filter the
 * errors, and name the files so that source maps find them.
 */
const KEPT_INTEGRATIONS = new Set([
  "EventFilters",
  "InboundFilters",
  "FunctionToString",
  "Dedupe",
  "DistDirRewriteFrames",
]);

/**
 * An error made for Sentry out of a failure: its class name, a fixed
 * sentence for the message, and the frames of the original stack, whole. The
 * message of the original is not read here (see `stackFrameLines`).
 */
export function errorFor(report: FailureReport): Error {
  const made = new Error(report.msg);
  made.name = report.info.error;
  const frames =
    report.error instanceof Error ? stackFrameLines(report.error) : [];
  made.stack = [`${made.name}: ${report.msg}`, ...frames].join("\n");
  return made;
}

/** How long a flush waits for the network, at most. */
export const FLUSH_TIMEOUT_MS = 2000;

/**
 * Sends what is waiting once the answer has left. On Vercel the function is
 * frozen when the answer is out, and a send that has not finished would wait
 * for the next wake-up, or be lost. The SDK flushes by itself only inside the
 * wrappers of the routes, which are off here (`autoInstrument: false`), so
 * this does it with `after` of Next.js: the same mechanism the sign-in route
 * uses for its e-mail, which Next.js hands to `waitUntil` on Vercel. The
 * answer is never held back and never changed; the wait is short, and a
 * flush that fails is swallowed. Outside a request (`after` refuses), the
 * flush simply starts without being awaited.
 */
function flushAfterTheAnswer(): void {
  const flush = async () => {
    try {
      await Sentry.flush(FLUSH_TIMEOUT_MS);
    } catch {
      // A send that fails is lost, never a reason to fail.
    }
  };
  try {
    after(flush);
  } catch {
    void flush();
  }
}

/** Sends the failure of a call to Sentry. */
export function reportServerFailure(report: FailureReport): void {
  Sentry.withScope((scope) => {
    scope.setTag(REPORTED_TAG, "1");
    if (report.route !== undefined) scope.setTag("route", report.route);
    const user: { id?: string; username?: string } = {};
    if (report.device !== undefined) user.id = report.device;
    if (report.member !== undefined) user.username = report.member;
    if (Object.keys(user).length > 0) scope.setUser(user);
    const { error: name, at: _at, ...origin } = report.info;
    void _at;
    scope.setContext("error", { name, ...origin });
    scope.setLevel("error");
    Sentry.captureException(errorFor(report));
  });
  flushAfterTheAnswer();
}

function start(): void {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: "production",
    // Errors only, no traces; and the provider of `@vercel/otel` stays.
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    // "static" is the lifecycle without streamed spans: the SDK then does not
    // add its `SpanStreaming` integration. No span is ever sent to Sentry.
    traceLifecycle: "static",
    maxBreadcrumbs: 0,
    beforeBreadcrumb: () => null,
    // Version 11 has no `sendDefaultPii`: `dataCollection` replaces it, and
    // everything it lists is off.
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    },
    integrations: (defaults) =>
      defaults.filter((integration) => KEPT_INTEGRATIONS.has(integration.name)),
    beforeSend: (event) => scrubServerEvent(event),
  });
  setFailureReporter(reportServerFailure);
}

try {
  start();
} catch {
  // Sentry that cannot start leaves the server as it is.
}

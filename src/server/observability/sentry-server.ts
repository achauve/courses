/**
 * Sentry on the server (ticket #204). Loaded by `src/instrumentation.ts`,
 * after OpenTelemetry's registration, and only when the environment gives a
 * project address (`NEXT_PUBLIC_SENTRY_DSN`): without it this file is never
 * imported and nothing is sent.
 *
 * What it does, and what it does not:
 * - it does not touch OpenTelemetry: `enableOpenTelemetrySetup: false` keeps
 *   Sentry from registering a tracer provider of its own, so the provider is
 *   the one of `@vercel/otel` (ticket #200), the only one. The spans go to
 *   Sentry by a span processor given to it (`./sentry-spans`); here, the
 *   `OpenTelemetry` integration puts the error and the log of a call on the
 *   trace of the span that is active, so that all three are linked;
 * - it wraps nothing: no automatic instrumentation of the routes, of the
 *   server components or of the proxy, and no `onRequestError` hook. The only
 *   way an error reaches Sentry is `reportServerFailure`, called by
 *   `api-log` for the five routes, next to the line of the log, and the only
 *   way a log does is `reportServerLog`, from the same line. This is why an
 *   error is never sent twice, and never with its message: nothing else is
 *   there to send it;
 * - an event is built from what the log may say (`describeError`), with the
 *   stack of the error and never its message, then rebuilt once more by
 *   `scrubServerEvent` before it leaves; a log is rebuilt by
 *   `scrubServerLog`.
 *
 * Whatever fails here is swallowed: Sentry never changes an answer.
 */
import * as Sentry from "@sentry/nextjs";
import { after } from "next/server";

import { REPORTED_TAG, scrubServerEvent } from "@/lib/monitoring/scrub";
import { scrubServerLog } from "@/lib/monitoring/scrub-telemetry";

import { stackFrameLines } from "./error-info";
import { setFailureReporter, type FailureReport } from "./failure-report";
import { setLogReporter, type LogReport } from "./log-report";
import { flushSpans } from "./sentry-spans";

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
 * flush simply starts without being awaited. It sends the errors, the logs
 * (which the SDK keeps in a buffer) and the spans (kept by the span
 * processor): `@vercel/otel` flushes the spans by itself on Vercel, and this
 * does it everywhere else, and for the logs.
 */
function flushAfterTheAnswer(): void {
  const flush = async () => {
    try {
      await Promise.all([Sentry.flush(FLUSH_TIMEOUT_MS), flushSpans()]);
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

/** Sends a line of the log of a call to Sentry Logs. */
export function reportServerLog(report: LogReport): void {
  Sentry.withScope((scope) => {
    const { member, device } = report.attributes;
    const user: { id?: string; username?: string } = {};
    if (typeof device === "string") user.id = device;
    if (typeof member === "string") user.username = member;
    if (Object.keys(user).length > 0) scope.setUser(user);
    Sentry.logger[report.level](report.message, report.attributes);
  });
  flushAfterTheAnswer();
}

function start(): void {
  const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
  if (!dsn) return;
  Sentry.init({
    dsn,
    environment: "production",
    // The provider of `@vercel/otel` stays the only one.
    enableOpenTelemetrySetup: false,
    enableRuntimeChannelInjection: false,
    // "static" is the lifecycle without streamed spans: the SDK then does not
    // add its `SpanStreaming` integration. The SDK makes no span of its own
    // here (`autoInstrument` is off, no sample rate is set): the spans come
    // from OpenTelemetry (`./sentry-spans`).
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
    integrations: (defaults) => [
      ...defaults.filter((integration) =>
        KEPT_INTEGRATIONS.has(integration.name),
      ),
      Sentry.openTelemetryIntegration(),
    ],
    beforeSend: (event) => scrubServerEvent(event),
    beforeSendLog: (log) => scrubServerLog(log),
  });
  setFailureReporter(reportServerFailure);
  setLogReporter(reportServerLog);
}

try {
  start();
} catch {
  // Sentry that cannot start leaves the server as it is.
}

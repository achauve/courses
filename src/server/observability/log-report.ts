/**
 * Where the lines of the log of the API go besides the console (ticket #204,
 * logs): to Sentry Logs, when the environment gives a project address. Same
 * shape as `./failure-report`: the code of Sentry registers itself here
 * (`./sentry-server`); without it nothing is reported and nothing is loaded.
 *
 * `api-log` hands over the line it has just written, field by field, from the
 * closed list below: numbers and short names, never a field the list does
 * not name (the stack `at`, in particular, stays in the console). The line is
 * never built from a request or a response.
 */

/** The fields of a line that may be reported, in the order they are read. */
export const REPORTED_FIELDS = [
  "route",
  "status",
  "ms",
  "member",
  "device",
  "schema",
  "received",
  "applied",
  "conflicts",
  "rejected",
  "leftOut",
  "rows",
  "from",
  "to",
  "more",
  "result",
  "error",
  "code",
  "table",
  "column",
  "constraint",
  "routine",
] as const;

export interface LogReport {
  level: "info" | "warn" | "error";
  /**
   * What the list of Sentry shows of a line: the route, the status and the
   * duration (`sync/pull 200 58 ms`), or the fixed sentence of the code for a
   * failure followed by the route. Never a name, a device or a value.
   */
  message: string;
  /** The fields of the line, from the closed list. */
  attributes: Record<string, string | number | boolean>;
}

/** Columns of the catalogue, `table.column`, separated by commas. */
export const COLUMN_NAMES =
  /^[A-Za-z]+(\.[A-Za-z]+)?(,[A-Za-z]+(\.[A-Za-z]+)?)*$/;

/** A route as the five routes name themselves: `sync/pull`, `auth/verify`. */
export const ROUTE = /^[a-z]+\/[a-z]+$/;

/**
 * The summary of a line. It is made of the validated route, status and
 * duration, and of the sentence of the code: no other field is read.
 */
export function summaryOf(line: Record<string, unknown>): string {
  const route =
    typeof line.route === "string" && ROUTE.test(line.route)
      ? line.route
      : undefined;
  if (typeof line.msg === "string") {
    return route === undefined ? line.msg : `${line.msg} (${route})`;
  }
  const parts: string[] = [];
  if (route !== undefined) parts.push(route);
  if (typeof line.status === "number" && Number.isFinite(line.status)) {
    parts.push(String(Math.round(line.status)));
  }
  if (typeof line.ms === "number" && Number.isFinite(line.ms)) {
    parts.push(`${Math.round(line.ms)} ms`);
  }
  return parts.length === 0 ? "API call" : parts.join(" ");
}

export type LogReporter = (report: LogReport) => void;

/** On `globalThis` for the same reason as the failure reporter: separate bundles. */
const REPORTER_KEY = Symbol.for("courses.logReporter");

type WithReporter = { [REPORTER_KEY]?: LogReporter };

/** Registers where the lines go; without argument, nowhere. */
export function setLogReporter(next?: LogReporter): void {
  (globalThis as WithReporter)[REPORTER_KEY] = next;
}

/** The report for a line of the log, from the closed list of fields. */
export function logReportOf(line: Record<string, unknown>): LogReport {
  const attributes: LogReport["attributes"] = {};
  for (const field of REPORTED_FIELDS) {
    const value = line[field];
    if (
      typeof value === "string" ||
      typeof value === "boolean" ||
      (typeof value === "number" && Number.isFinite(value))
    ) {
      attributes[field] = value;
    }
  }
  // The names Sentry and OpenTelemetry give the route and the status, next
  // to ours: they are what the spans carry, so that a log and a span are
  // filtered and grouped by the same attribute.
  if (typeof attributes.route === "string" && ROUTE.test(attributes.route)) {
    attributes["http.route"] = `/api/${attributes.route}`;
  }
  if (typeof attributes.status === "number") {
    attributes["http.response.status_code"] = attributes.status;
  }
  const level =
    line.level === "error" || line.level === "warn" ? line.level : "info";
  return { level, message: summaryOf(line), attributes };
}

/** Reports a line. Never throws, never waits. */
export function reportLog(line: Record<string, unknown>): void {
  try {
    const reporter = (globalThis as WithReporter)[REPORTER_KEY];
    if (reporter === undefined) return;
    reporter(logReportOf(line));
  } catch {
    // Reporting a line is never a reason to fail.
  }
}

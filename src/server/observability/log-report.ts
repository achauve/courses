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
  /** A fixed sentence of the code. */
  message: string;
  /** The fields of the line, from the closed list. */
  attributes: Record<string, string | number | boolean>;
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
  const level =
    line.level === "error" || line.level === "warn" ? line.level : "info";
  return {
    level,
    message: typeof line.msg === "string" ? line.msg : "API call",
    attributes,
  };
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

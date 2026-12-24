/**
 * The calls to the database in the traces (ticket #200): one span for each
 * query, with the text of the query, its duration and the number of rows.
 *
 * The text is the one the code wrote, with `$1`, `$2` where a value goes:
 * the values are never read here, and neither is the message of an error
 * (a database error repeats the offending value in it). A span has the code
 * of the error and the type of the error, nothing else.
 *
 * Both ways of querying are covered: `pool.query`, and the connections taken
 * with `pool.connect()` (almost all of the synchronisation works on one, in a
 * transaction). A query given a callback, or an object that submits itself,
 * goes through untouched. Whatever fails in the tracing, the query is made
 * all the same, once, and its result or its error is the one the caller gets.
 * Server side only.
 */
import { SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import type { Pool, PoolClient } from "pg";

/** The longest text of a query kept on a span. */
export const MAX_QUERY_TEXT = 500;

const TRACED = Symbol.for("courses.tracedQuery");

type Query = (...args: unknown[]) => unknown;

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { then?: unknown }).then === "function"
  );
}

/** The text of the query to keep: on one line, cut when long. */
export function queryTextOf(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > MAX_QUERY_TEXT
    ? `${flat.slice(0, MAX_QUERY_TEXT)}…`
    : flat;
}

/** The text of the query out of the arguments of `query`, when it is traced. */
function tracedText(args: unknown[]): string | undefined {
  const [first] = args;
  if (args.some((argument) => typeof argument === "function")) {
    return undefined;
  }
  if (typeof first === "string") return first;
  if (
    typeof first === "object" &&
    first !== null &&
    typeof (first as { text?: unknown }).text === "string" &&
    typeof (first as { submit?: unknown }).submit !== "function"
  ) {
    return (first as { text: string }).text;
  }
  return undefined;
}

function startSpan(text: string): Span | undefined {
  try {
    const flat = queryTextOf(text);
    const verb = /^[a-z]+/i.exec(flat)?.[0].toLowerCase() ?? "query";
    const span = trace.getTracer("courses").startSpan(`pg ${verb}`);
    span.setAttribute("db.system.name", "postgresql");
    span.setAttribute("db.query.text", flat);
    return span;
  } catch {
    return undefined;
  }
}

function endSpan(span: Span | undefined, outcome: unknown, error?: unknown) {
  if (span === undefined) return;
  try {
    if (error !== undefined) {
      const named = error as { name?: unknown; code?: unknown };
      if (typeof named.code === "string" && /^\w{1,40}$/.test(named.code)) {
        span.setAttribute("db.response.status_code", named.code);
      }
      if (
        typeof named.name === "string" &&
        /^[\w$.-]{1,64}$/.test(named.name)
      ) {
        span.setAttribute("error.type", named.name);
      }
      span.setStatus({ code: SpanStatusCode.ERROR });
    } else {
      const rows = (outcome as { rowCount?: unknown } | null)?.rowCount;
      if (typeof rows === "number") {
        span.setAttribute("db.response.returned_rows", rows);
      }
    }
    span.end();
  } catch {
    // A span that cannot be closed is not worth a failed query.
  }
}

/** The same function, with a span around the queries that return a promise. */
export function traceQuery(original: Query): Query {
  return function traced(this: unknown, ...args: unknown[]): unknown {
    let span: Span | undefined;
    try {
      const text = tracedText(args);
      if (text !== undefined) span = startSpan(text);
    } catch {
      span = undefined;
    }
    let result: unknown;
    try {
      result = original.apply(this, args);
    } catch (error) {
      endSpan(span, undefined, error);
      throw error;
    }
    if (span === undefined) return result;
    if (!isThenable(result)) {
      endSpan(span, result);
      return result;
    }
    // Same promise to the caller: the span is closed on the side, and an error
    // is still the caller's to handle.
    result.then(
      (outcome) => endSpan(span, outcome),
      (error: unknown) => endSpan(span, undefined, error ?? new Error()),
    );
    return result;
  };
}

function patch(target: { query: unknown }): void {
  const marked = target as { query: Query & { [TRACED]?: true } };
  if (marked.query[TRACED] === true) return;
  const traced = traceQuery(marked.query.bind(target) as Query) as Query & {
    [TRACED]?: true;
  };
  traced[TRACED] = true;
  marked.query = traced;
}

/**
 * Traces the queries of a pool and of every connection it opens. Called once,
 * where the pool is created.
 */
export function tracePool(pool: Pool): Pool {
  try {
    patch(pool);
    // 'connect' is emitted for each new connection, before it is handed out.
    pool.on("connect", (client: PoolClient) => {
      try {
        patch(client);
      } catch {
        // The connection is used untraced.
      }
    });
  } catch {
    // The pool is used untraced.
  }
  return pool;
}

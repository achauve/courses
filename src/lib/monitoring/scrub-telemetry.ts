/**
 * What may leave for Sentry in a span or a log (ticket #204, traces and
 * logs). The same stance as `scrub.ts` for errors: a span or a log is rebuilt
 * from a closed list of fields and attributes, and whatever the code does not
 * know is not sent. Nothing here reads the network or the database, and
 * nothing here throws.
 *
 * What a span and a log never hold: an e-mail address, a code, a token, a
 * cookie, a secret, a variable of the environment; anything the household
 * wrote; a body or a header of a request or a response; the values of a
 * query (the text of a query is the one the code wrote, with `$1` where a
 * value goes). Every address is cut to its path: the link of the sign-in page
 * carries its token in the fragment.
 *
 * Pure functions and types only: nothing of Sentry is imported at run time,
 * so this file brings nothing into a bundle.
 */
import type { Log } from "@sentry/nextjs";

import { methodOf, scrubText, scrubUrl } from "./scrub";

/** The attribute that tells which sign-out a span or a log was made after. */
export const GENERATION_ATTRIBUTE = "app.gen";

/** A text of a name or a category: short, on one line. */
export function shortName(value: string): string {
  return value.replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 80);
}

const IDENTIFIER = /^[\w$.-]{1,64}$/;
const CODE = /^\w{1,40}$/;
const DEVICE = /^[0-9a-f]{8}$/;
const HEX_16 = /^[0-9a-f]{16}$/;
const SOURCE = /^(route|url|custom|view|component|task)$/;
const WORD = /^[a-z][a-zA-Z_]{0,39}$/;

/** What an attribute is worth, or `undefined` when it is not to be sent. */
type Rule = (value: unknown) => string | number | boolean | undefined;

function matching(pattern: RegExp): Rule {
  return (value) =>
    typeof value === "string" && pattern.test(value) ? value : undefined;
}

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function boolean(value: unknown): boolean | undefined {
  return typeof value === "boolean" ? value : undefined;
}

function text(value: unknown): string | undefined {
  return typeof value === "string" ? shortName(value) : undefined;
}

function method(value: unknown): string | undefined {
  return methodOf(value);
}

/**
 * The name of a span. The names the code gives (`pg select`, `api sync/push`,
 * `sync pull`) stay as they are; a name that starts with a method and an
 * address (`GET /api/sync/push`, `GET https://host/path?x=1`) keeps the method
 * and the path of the address; any other name goes through the cleaning of a
 * text of an error.
 */
export function spanName(name: unknown): string {
  if (typeof name !== "string") return "span";
  const flat = shortName(name);
  const withAddress = /^(?:([a-z]+) )?([A-Z]+) (\S+)$/.exec(flat);
  if (withAddress !== null && methodOf(withAddress[2]) !== undefined) {
    const prefix = withAddress[1] === undefined ? "" : `${withAddress[1]} `;
    return `${prefix}${withAddress[2]} ${scrubUrl(withAddress[3] ?? "")}`;
  }
  return scrubText(flat);
}

/** Where an address of any kind goes: as a path, under one key. */
const ADDRESS_KEYS = [
  "url.full",
  "url",
  "http.url",
  "http.target",
  "url.path",
  "http.route",
];

/** The numeric attributes the browser measures of a page load. */
const NUMBER_PREFIXES = ["browser.web_vital."];
const NUMBER_KEYS = new Set([
  "http.response.status_code",
  "http.status_code",
  "sentry.sample_rate",
  "http.response_content_length",
  "http.decoded_response_content_length",
  "http.response_transfer_size",
  "http.response.body.size",
  "http.response.size",
]);

/** The text attributes of a span of the browser. */
const BROWSER_SPAN_TEXT: Record<string, Rule> = {
  "sentry.op": matching(IDENTIFIER),
  "sentry.origin": matching(IDENTIFIER),
  "sentry.source": matching(SOURCE),
  "sentry.release": matching(IDENTIFIER),
  "sentry.environment": matching(IDENTIFIER),
  "sentry.sdk.name": matching(IDENTIFIER),
  "sentry.sdk.version": matching(IDENTIFIER),
  "sentry.segment.id": matching(HEX_16),
  "sentry.segment.name": (value) =>
    typeof value === "string" ? spanName(value) : undefined,
  "sentry.idle_span_finish_reason": matching(WORD),
  "http.request.method": method,
  "http.method": method,
  "user.id": matching(DEVICE),
  "user.name": text,
};

/** A value as the SDK holds it: bare, or with its type (`{ value, type }`). */
function bare(value: unknown): unknown {
  if (value !== null && typeof value === "object" && "value" in value) {
    return (value as { value: unknown }).value;
  }
  return value;
}

type RawAttributes = Record<string, unknown> | undefined;

/** The attributes of a span of the browser, rebuilt from the closed list. */
function browserAttributes(
  attributes: RawAttributes,
): Record<string, string | number | boolean> {
  const clean: Record<string, string | number | boolean> = {};
  if (attributes === undefined) return clean;
  for (const [key, raw] of Object.entries(attributes)) {
    const value = bare(raw);
    const rule = BROWSER_SPAN_TEXT[key];
    if (rule !== undefined) {
      const kept = rule(value);
      if (kept !== undefined) clean[key] = kept;
      continue;
    }
    if (
      NUMBER_KEYS.has(key) ||
      NUMBER_PREFIXES.some((prefix) => key.startsWith(prefix))
    ) {
      const kept = finite(value);
      if (kept !== undefined) clean[key] = kept;
    }
  }
  // One path, whichever key the address came under.
  for (const key of ADDRESS_KEYS) {
    const address = bare(attributes[key]);
    if (typeof address === "string") {
      clean["url.path"] = scrubUrl(address);
      break;
    }
  }
  return clean;
}

/** The fields of a streamed span of the SDK that the cleaning reads. */
interface SpanFields {
  trace_id: string;
  parent_span_id?: string;
  span_id: string;
  name: string;
  start_timestamp: number;
  end_timestamp?: number;
  status: "ok" | "error";
  is_segment: boolean;
  attributes: RawAttributes;
}

export interface SpanScrubOptions {
  /**
   * The sign-out this page is at, when somebody is signed in; `undefined`
   * when nobody is: the span is then marked for no generation, and the
   * transport lets nothing through for it (see `dropOutdatedTelemetry`).
   */
  generation: number | undefined;
}

/**
 * A span of the browser, rebuilt from a closed list: its ids, its name cut as
 * a name, its times and status, and the attributes above. No link, no
 * attribute the list does not know. The address is a path.
 */
export function scrubBrowserSpan<T extends SpanFields>(
  span: T,
  { generation }: SpanScrubOptions,
): T {
  const attributes = browserAttributes(span.attributes);
  if (generation !== undefined) attributes[GENERATION_ATTRIBUTE] = generation;
  const clean: SpanFields = {
    trace_id: span.trace_id,
    span_id: span.span_id,
    name: spanName(span.name),
    start_timestamp: span.start_timestamp,
    status: span.status === "error" ? "error" : "ok",
    is_segment: span.is_segment === true,
    attributes,
  };
  if (span.parent_span_id !== undefined) {
    clean.parent_span_id = span.parent_span_id;
  }
  if (span.end_timestamp !== undefined) {
    clean.end_timestamp = span.end_timestamp;
  }
  return clean as T;
}

/** The attributes the SDK puts on a log, and the two it never should. */
const LOG_BROWSER: Record<string, Rule> = {
  "sentry.release": matching(IDENTIFIER),
  "sentry.environment": matching(IDENTIFIER),
  "sentry.sdk.name": matching(IDENTIFIER),
  "sentry.sdk.version": matching(IDENTIFIER),
  "sentry.origin": matching(IDENTIFIER),
  "sentry.trace.parent_span_id": matching(HEX_16),
  "user.id": matching(DEVICE),
  "user.name": text,
};

/** The longest message of a log that is kept. */
export const MAX_LOG_MESSAGE = 300;

/**
 * A log of the browser (the console), or `null` when nothing may be said:
 * nobody is signed in, or the page is the sign-in page (where a code of six
 * digits is typed, as for the message of an error). The message goes through
 * the cleaning of the message of an error; the values of its template and its
 * parameters, which hold the arguments of the call, are dropped.
 */
export function scrubBrowserLog(
  log: Log,
  options: { generation: number | undefined; onSignInScreen: boolean },
): Log | null {
  if (options.generation === undefined || options.onSignInScreen) return null;
  const attributes: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(LOG_BROWSER)) {
    const kept = rule(bare(log.attributes?.[key]));
    if (kept !== undefined) attributes[key] = kept;
  }
  attributes[GENERATION_ATTRIBUTE] = options.generation;
  return {
    level: log.level,
    message: scrubText(String(log.message)).slice(0, MAX_LOG_MESSAGE),
    attributes,
  };
}

/** What a line of the log of a route may say, and the shape of each value. */
const SERVER_LOG_KEYS: Record<string, Rule> = {
  route: matching(/^[a-z]+\/[a-z]+$/),
  status: finite,
  ms: finite,
  member: text,
  device: matching(DEVICE),
  schema: finite,
  received: finite,
  applied: finite,
  conflicts: finite,
  rejected: finite,
  rows: finite,
  from: finite,
  to: finite,
  more: boolean,
  result: matching(WORD),
  error: matching(IDENTIFIER),
  code: matching(CODE),
  table: matching(IDENTIFIER),
  column: matching(IDENTIFIER),
  constraint: matching(IDENTIFIER),
  routine: matching(IDENTIFIER),
  "sentry.release": matching(IDENTIFIER),
  "sentry.environment": matching(IDENTIFIER),
  "sentry.sdk.name": matching(IDENTIFIER),
  "sentry.sdk.version": matching(IDENTIFIER),
  "sentry.trace.parent_span_id": matching(HEX_16),
  "user.id": matching(DEVICE),
  "user.name": text,
};

/**
 * A log of the server, rebuilt from the closed list of the line of a route
 * (`api-log`): the same fields, numbers and short names. The message is the
 * fixed sentence of the code. The template and the parameters the SDK adds,
 * and anything else, are dropped. Never the stack (`at`).
 */
export function scrubServerLog(log: Log): Log {
  const attributes: Record<string, unknown> = {};
  for (const [key, rule] of Object.entries(SERVER_LOG_KEYS)) {
    const kept = rule(bare(log.attributes?.[key]));
    if (kept !== undefined) attributes[key] = kept;
  }
  return {
    level: log.level,
    message: scrubText(String(log.message)).slice(0, MAX_LOG_MESSAGE),
    attributes,
  };
}

/** The items of an envelope, as far as the cleaning reads them. */
interface EnvelopeItemHeader {
  type?: string;
  item_count?: number;
}
type EnvelopeLike = [Record<string, unknown>, [unknown, unknown][]];

interface Container {
  items?: { attributes?: Record<string, unknown> }[];
}

/** The part of the envelope header that names the page: a path, not an address. */
function cleanTraceHeader(header: Record<string, unknown>) {
  const trace = header.trace;
  if (trace === null || typeof trace !== "object") return header;
  const source = trace as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  for (const key of [
    "trace_id",
    "public_key",
    "release",
    "environment",
    "sample_rate",
    "sampled",
  ]) {
    if (source[key] !== undefined) kept[key] = source[key];
  }
  if (typeof source.transaction === "string") {
    kept.transaction = spanName(source.transaction);
  }
  return { ...header, trace: kept };
}

/**
 * The envelope as it goes to the network, with the spans and the logs of
 * the past taken out. A span or a log leaves only if it was made after the
 * last sign-out and with somebody signed in (`GENERATION_ATTRIBUTE` is the
 * sign-out it was made after); the mark itself never leaves. What was made
 * before a sign-out, and what was made while nobody was signed in (no
 * generation), goes nowhere, whenever the SDK flushes its buffer. An envelope that holds
 * nothing else is dropped (`undefined`). Items of any other kind (the errors)
 * are left as they are.
 */
export function dropOutdatedTelemetry<T extends EnvelopeLike>(
  envelope: T,
  generation: number | undefined,
): T | undefined {
  const [header, items] = envelope;
  const kept: [unknown, unknown][] = [];
  let telemetry = false;
  for (const [itemHeader, payload] of items) {
    const type = (itemHeader as EnvelopeItemHeader | undefined)?.type;
    if (type !== "span" && type !== "log") {
      kept.push([itemHeader, payload]);
      continue;
    }
    telemetry = true;
    const container = payload as Container;
    const current = (container.items ?? []).filter(
      (item) =>
        generation !== undefined &&
        bare(item.attributes?.[GENERATION_ATTRIBUTE]) === generation,
    );
    if (current.length === 0) continue;
    const unmarked = current.map((item) => {
      const rest = { ...item.attributes };
      delete rest[GENERATION_ATTRIBUTE];
      return { ...item, attributes: rest };
    });
    kept.push([
      { ...(itemHeader as object), item_count: unmarked.length },
      { ...container, items: unmarked },
    ]);
  }
  if (kept.length === 0) return undefined;
  return [telemetry ? cleanTraceHeader(header) : header, kept] as T;
}

/** Whether an envelope holds an error, which is what waits while offline. */
export function holdsAnError(envelope: EnvelopeLike): boolean {
  return envelope[1].some(([header]) => {
    const type = (header as EnvelopeItemHeader | undefined)?.type;
    return type === "event";
  });
}

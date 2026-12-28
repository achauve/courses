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

import {
  SIGN_IN_PATH,
  methodOf,
  scrubText,
  scrubUrl,
  selectorOnly,
} from "./scrub";

/** The attribute that tells which sign-out a span or a log was made after. */
export const GENERATION_ATTRIBUTE = "app.gen";

/** The attribute of a request the device gave up on (ticket #322). */
export const TIMED_OUT_ATTRIBUTE = "app.timed_out";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/g;

/** A text of a name or a category: short, on one line. */
export function shortName(value: string): string {
  return value.replace(CONTROL_CHARACTERS, "").slice(0, 80);
}

function ownKey(rules: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(rules, key);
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
  // Cleaned first and cut after: an address or a token that straddles the
  // cut would no longer be recognised. `scrubUrl` and `scrubText` limit how
  // much they read.
  const flat = name.replace(CONTROL_CHARACTERS, "");
  const withAddress = /^(?:([a-z]+) )?([A-Z]+) (\S+)$/.exec(flat);
  if (withAddress !== null && methodOf(withAddress[2]) !== undefined) {
    const prefix = withAddress[1] === undefined ? "" : `${withAddress[1]} `;
    return `${prefix}${withAddress[2]} ${scrubUrl(withAddress[3] ?? "")}`.slice(
      0,
      80,
    );
  }
  return scrubText(flat).slice(0, 80);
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
  // Interactions, long frames and the timings of a request (numbers only).
  "sentry.exclusive_time",
  "browser.script.source_char_position",
  "http.request.redirect_start",
  "http.request.redirect_end",
  "http.request.worker_start",
  "http.request.fetch_start",
  "http.request.domain_lookup_start",
  "http.request.domain_lookup_end",
  "http.request.connect_start",
  "http.request.secure_connection_start",
  "http.request.connection_end",
  "http.request.request_start",
  "http.request.response_start",
  "http.request.response_end",
  "http.request.time_to_first_byte",
  "http.response.status_code",
  "http.status_code",
  "sentry.sample_rate",
  "http.response_content_length",
  "http.decoded_response_content_length",
  "http.response_transfer_size",
  "http.response.body.size",
  "http.response.size",
]);

/**
 * An element told as its tags and its classes: the same cleaning as the click
 * of the trail of actions. An id, an attribute between brackets (a title, a
 * label) and any other character go; nothing remains of a text.
 */
function selector(value: unknown): string | undefined {
  // What the SDK says of an element it cannot describe.
  if (typeof value !== "string" || value.trim() === "<unknown>") {
    return undefined;
  }
  const kept = selectorOnly(value).trim();
  return kept === "" ? undefined : kept;
}

/** An address of a script or of an image: its path, never its parameters. */
function addressPath(value: unknown): string | undefined {
  return typeof value === "string" ? scrubUrl(value) : undefined;
}

const CLS_SOURCE = /^browser\.web_vital\.cls\.source\.\d{1,2}$/;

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
  // What the interaction, the long frame and the largest paint say of an
  // element or a script: tags and classes, names of code, paths.
  "browser.web_vital.inp.target": selector,
  "browser.web_vital.inp.interaction_type": matching(/^[a-z-]{1,20}$/),
  "browser.web_vital.lcp.element": selector,
  "browser.web_vital.lcp.url": addressPath,
  "ui.component_name": matching(IDENTIFIER),
  "browser.script.invoker": selector,
  "browser.script.invoker_type": matching(/^[a-z-]{1,30}$/),
  "code.file.path": addressPath,
  "code.function.name": matching(IDENTIFIER),
  // How the request travelled: `http` and `1.1`, `2`, `3`.
  "network.protocol.name": matching(/^[a-z]{1,10}$/),
  "network.protocol.version": matching(/^[\w.]{1,10}$/),
  // A request of the sync given up on for lack of an answer (ticket #322).
  [TIMED_OUT_ATTRIBUTE]: boolean,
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
    const rule = ownKey(BROWSER_SPAN_TEXT, key)
      ? BROWSER_SPAN_TEXT[key]
      : CLS_SOURCE.test(key)
        ? selector
        : undefined;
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
  /** Whether the page is the sign-in page: nothing is said of it. */
  onSignInScreen?: boolean;
  /**
   * When the last sign-out of this page happened (milliseconds since the
   * epoch): a span that started before it was made for the person who left.
   */
  signedOutAt?: number;
}

/** The sign-in routes: their calls say nothing of the person who is signed in. */
const SIGN_IN_API = "/api/auth/";

/**
 * Whether a span is not to leave at all: made on the sign-in page or by its
 * calls, or started before the last sign-out. The span is then sent without
 * its mark, and the transport drops it.
 */
function withheld(
  span: SpanFields,
  attributes: Record<string, string | number | boolean>,
  options: SpanScrubOptions,
): boolean {
  if (options.onSignInScreen === true) return true;
  if (
    options.signedOutAt !== undefined &&
    typeof span.start_timestamp === "number" &&
    span.start_timestamp * 1000 < options.signedOutAt
  ) {
    return true;
  }
  const path = attributes["url.path"];
  if (
    typeof path === "string" &&
    (path === SIGN_IN_PATH || path.startsWith(SIGN_IN_API))
  ) {
    return true;
  }
  return attributes["sentry.segment.name"] === SIGN_IN_PATH;
}

/**
 * The name of a span of the browser. The SDK names the call of a route by its
 * host (`POST localhost`); the name that tells the calls apart is the method
 * and the path, which are read from the cleaned attributes.
 */
function browserSpanName(
  span: SpanFields,
  attributes: Record<string, string | number | boolean>,
): string {
  const path = attributes["url.path"];
  const method = attributes["http.request.method"] ?? attributes["http.method"];
  if (
    attributes["sentry.op"] === "http.client" &&
    typeof path === "string" &&
    typeof method === "string"
  ) {
    return spanName(`${method} ${path}`);
  }
  return spanName(span.name);
}

/**
 * A span of the browser, rebuilt from a closed list: its ids, its name cut as
 * a name, its times and status, and the attributes above. No link, no
 * attribute the list does not know. The address is a path. Never throws: a
 * span that cannot be read is sent bare and without its mark, which the
 * transport drops.
 */
export function scrubBrowserSpan<T extends SpanFields>(
  span: T,
  options: SpanScrubOptions,
): T {
  try {
    const attributes = browserAttributes(span.attributes);
    const name = browserSpanName(span, attributes);
    if (attributes["sentry.segment.name"] !== undefined) {
      attributes["sentry.segment.name"] = span.is_segment
        ? name
        : spanName(attributes["sentry.segment.name"]);
    }
    if (
      options.generation !== undefined &&
      !withheld(span, attributes, options)
    ) {
      attributes[GENERATION_ATTRIBUTE] = options.generation;
    }
    const clean: SpanFields = {
      trace_id: span.trace_id,
      span_id: span.span_id,
      name,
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
  } catch {
    return {
      trace_id: span.trace_id,
      span_id: span.span_id,
      name: "span",
      start_timestamp: span.start_timestamp,
      end_timestamp: span.end_timestamp,
      status: "ok",
      is_segment: false,
      attributes: {},
    } as unknown as T;
  }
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

/** A message cleaned like the message of an error, then cut short. */
function logMessage(message: unknown): string {
  return scrubText(String(message)).slice(0, MAX_LOG_MESSAGE);
}

/** What a call of the console is said as, an argument at a time. */
function describeArgument(value: unknown): string {
  if (value === null) return "null";
  switch (typeof value) {
    case "string":
      return "[text]";
    case "number":
    case "boolean":
    case "bigint":
    case "undefined":
      return String(value);
    case "function":
      return "[function]";
    case "symbol":
      return "[symbol]";
    default: {
      if (Array.isArray(value)) return "[array]";
      const named = value as { name?: unknown; message?: unknown };
      if (typeof named.message === "string" && typeof named.name === "string") {
        return /^\w{1,40}$/.test(named.name) ? named.name : "Error";
      }
      return "[object]";
    }
  }
}

/**
 * The message of a log of the console, from the arguments of the call, never
 * from their text: the first argument, when it is a text, is the sentence the
 * code wrote and is cleaned like the message of an error; every other
 * argument is told by its kind (`[text]`, `[object]`, or the name of the
 * class of an error), so that an object, a list or an error that holds what
 * the household wrote leaves none of it.
 */
export function consoleLogMessage(args: readonly unknown[]): string {
  const [first, ...others] = args;
  const parts: string[] = [];
  if (typeof first === "string") {
    parts.push(scrubText(first));
  } else if (args.length > 0) {
    parts.push(describeArgument(first));
  }
  for (const other of others.slice(0, 10)) parts.push(describeArgument(other));
  if (others.length > 10) parts.push("…");
  return parts.join(" ").slice(0, MAX_LOG_MESSAGE);
}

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
    message: logMessage(log.message),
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
  // `table.column`, separated by commas (see `log-report.ts`).
  leftOut: matching(/^[A-Za-z]+(\.[A-Za-z]+)?(,[A-Za-z]+(\.[A-Za-z]+)?)*$/),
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
  // The names the spans use for the same two facts (see `log-report.ts`).
  "http.route": matching(/^\/api\/[a-z]+\/[a-z]+$/),
  "http.response.status_code": finite,
};

/**
 * What the message of a log of the server may be: the words of a sentence of
 * the code, a route and numbers (`sync/pull 200 58 ms`, `Sync: the request
 * failed (sync/pull)`). Anything else (a quote, a bracket, an `@`, a `=`, a
 * `?`) is not a message of ours and is replaced by the plain sentence.
 */
const SERVER_MESSAGE = /^[A-Za-z0-9 :,.'()/_-]{1,200}$/;

function serverLogMessage(message: unknown): string {
  const text = String(message);
  return SERVER_MESSAGE.test(text) ? logMessage(text) : "API call";
}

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
    message: serverLogMessage(log.message),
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
 * nothing else is dropped (`undefined`). The errors and the reports of the
 * SDK are left as they are; any other kind of item is dropped.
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
      // The errors, and the counts of what the SDK dropped. Any other kind
      // of item (a whole transaction, a metric) is not one this application
      // asks for, and is not let through.
      if (type === "event" || type === "client_report") {
        kept.push([itemHeader, payload]);
      } else {
        telemetry = true;
      }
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
      // The SDK may write the raw name of the segment back after the cleaning.
      const segment = bare(rest["sentry.segment.name"]);
      if (typeof segment === "string") {
        rest["sentry.segment.name"] = {
          type: "string",
          value: spanName(segment),
        };
      }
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

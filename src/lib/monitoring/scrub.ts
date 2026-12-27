/**
 * What may leave for Sentry (ticket #204). Sentry is an outside service: an
 * event and the trail of actions before it are built here from a closed list
 * of fields, and every text and address that stays goes through the functions
 * below. Nothing here reads the network or the database, and nothing here
 * throws.
 *
 * The rules, in the order of the ticket:
 * 1. no e-mail address, token, code, cookie, secret or variable;
 * 2. an address of a page is cut to its path: the link of the sign-in page
 *    carries its token in the fragment (`/connexion#jeton=…`);
 * 3. no body or header of a request or response;
 * 4. a message that holds an address, a link or a token-like string is
 *    cleaned, and on the sign-in screen (where a code of six digits is typed)
 *    a message is never sent; on the server a message is never read.
 *
 * Pure functions and types only: the Sentry types are erased at build, so
 * that this file brings nothing into a bundle.
 */
import type { Breadcrumb, ErrorEvent } from "@sentry/nextjs";

/** The sign-in page; a test keeps it equal to `SIGN_IN_PAGE` of the auth protocol. */
export const SIGN_IN_PATH = "/connexion";

/** Placeholders written where something was removed. */
const EMAIL = "[email]";
const TOKEN = "[token]";
const SECRET = "[removed]";

/**
 * How much of a text is read at all. Every function below that rewrites a text
 * applies it before its patterns, so that the time it takes has a limit
 * whatever it is given.
 */
const MAX_INPUT = 2000;

/**
 * The start of a text too long to be read whole, without its last word: cut
 * in two, an address or a token would no longer be recognised.
 */
function boundedText(text: string): string {
  if (text.length <= MAX_INPUT) return text;
  const start = text.slice(0, MAX_INPUT);
  let end = start.length;
  while (end > 0 && !/\s/.test(start.charAt(end - 1))) end -= 1;
  return start.slice(0, end);
}

/** The same for an address: without its parameters, then its last segment. */
function boundedUrl(url: string): string {
  if (url.length <= MAX_INPUT) return url;
  const path = scrubScriptUrl(url);
  if (path.length <= MAX_INPUT) return path;
  return path.slice(0, path.lastIndexOf("/", MAX_INPUT - 1) + 1);
}

/**
 * An address reduced to its path: no origin, no `?` and no `#`; an address
 * that is not an `http(s)` one is `/`. What cannot be read as an address is
 * cut at the first `?` or `#`.
 */
export function scrubUrl(address: string): string {
  if (typeof address !== "string") return "/";
  const url = boundedUrl(address);
  try {
    const parsed = new URL(url, "http://path.invalid");
    // `data:`, `mailto:`, `blob:`, `javascript:`: what follows the scheme is
    // not a path, and may be the content itself.
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return "/";
    return withoutAddresses(parsed.pathname) || "/";
  } catch {
    // What cannot be read as an address is cut at its parameters; one that
    // carries a user or a scheme is not a path at all.
    const path = scrubScriptUrl(url);
    if (path === "" || /^[a-z][a-z0-9+.-]*:\/\//i.test(path)) return "/";
    return withoutAddresses(path);
  }
}

/**
 * The e-mail addresses written in a text, plainly (`@`) or as in an address of
 * a page (`%40`), replaced. Each run of characters an address may hold is read
 * once, part by part between its `@`: one pattern for the whole address would
 * try again from every character of a long run.
 */
function withoutAddresses(text: string): string {
  return text.replace(ADDRESS_CHARACTERS, (run) => {
    const parts = run.split("@");
    const kept: string[] = [];
    let index = 0;
    while (index < parts.length) {
      const part = parts[index] ?? "";
      if (part !== "" && isDomain(parts[index + 1] ?? "")) {
        kept.push(EMAIL);
        index += 2;
      } else {
        // Something comes before the `%40`, and a domain after it.
        const at = part.indexOf("%40", 1);
        kept.push(at !== -1 && isDomain(part.slice(at + 3)) ? EMAIL : part);
        index += 1;
      }
    }
    return kept.join("@");
  });
}

/** Whether a dot stands between two characters: `example.test`. */
function isDomain(part: string): boolean {
  return part.slice(1, -1).includes(".");
}

/**
 * A script address without its parameters and fragment: it keeps its origin
 * and path, which source maps are looked up by.
 */
export function scrubScriptUrl(url: string): string {
  if (typeof url !== "string") return "";
  const cut = url.search(/[?#]/);
  return cut === -1 ? url : url.slice(0, cut);
}

// An address or a path with parameters runs to the next space or quote: a
// closing bracket may belong to the parameters (`?q=(maison)%20pommes`).
const ADDRESS_IN_TEXT = /\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>]+/gi;
// What an e-mail address is made of, its `@` included.
const ADDRESS_CHARACTERS = /[^\s<>"'()[\]]+/g;
const PATH_WITH_QUERY = /(\/[\w\-./%~]*)[?#][^\s"'<>]+/g;
const NAMED_SECRET =
  /\b(token|jeton|secret|password|cookie|authorization|apikey|api_key)(=|:\s*)[^\s"'&;,]+/gi;
const LONG_RUN = /[A-Za-z0-9_-]{32,}/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * A text of an error or of the trail of actions, cleaned: an e-mail address,
 * an address with its parameters, a named secret (`jeton=…`) and a string of
 * 32 characters or more that looks like a token are replaced. Any other text,
 * a word the household typed included, is left as it is.
 */
export function scrubText(text: string): string {
  if (typeof text !== "string") return "";
  const addressesCut = boundedText(text)
    .replace(ADDRESS_IN_TEXT, (address) => scrubUrl(address))
    .replace(PATH_WITH_QUERY, "$1");
  return withoutAddresses(addressesCut)
    .replace(NAMED_SECRET, (_match, name: string) => `${name}=${SECRET}`)
    .replace(LONG_RUN, (run) => (UUID.test(run) ? run : TOKEN));
}

/**
 * The selector of an element (`button.px-3 > span`): its tag and its classes.
 * The attributes between brackets (a title, a label, an `alt`) may hold a
 * text, and an `#id` may name a store or a dish: both go, and so does any
 * character a selector made of tags and classes does not need.
 */
export function selectorOnly(text: string): string {
  return withoutBrackets(text.slice(0, MAX_INPUT))
    .replace(/#[^\s.>:]*/g, "")
    .replace(/[^\w.:\-/> ]/g, "")
    .slice(0, 300);
}

/**
 * The text without what stands between brackets, brackets included, read once
 * from start to end. A bracket between quotes closes nothing; a quote that is
 * never closed is an ordinary character. What follows a bracket that is never
 * closed goes too: it is an attribute cut short.
 */
function withoutBrackets(text: string): string {
  let kept = "";
  let start = 0;
  for (;;) {
    const open = text.indexOf("[", start);
    if (open === -1) return kept + text.slice(start);
    kept += text.slice(start, open);
    start = afterBracket(text, open + 1);
  }
}

/** Where the text goes on after the bracket opened just before `from`. */
function afterBracket(text: string, from: number): number {
  let index = from;
  while (index < text.length) {
    const character = text.charAt(index);
    if (character === "]") return index + 1;
    const quoted = character === '"' || character === "'";
    const close = quoted ? text.indexOf(character, index + 1) : -1;
    index = (close === -1 ? index : close) + 1;
  }
  return text.length;
}

const NUMBER_KEYS = ["status_code", "request_body_size", "response_body_size"];
const METHODS = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/;
const LEVELS = new Set(["fatal", "error", "warning", "log", "info", "debug"]);

/** An HTTP method as the SDK writes it, or nothing. */
export function methodOf(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const method = value.toUpperCase();
  return METHODS.test(method) ? method : undefined;
}

/**
 * A step of the trail of actions, rebuilt from a closed list, or `null` to
 * drop it. The console is dropped. A click or an input keeps the selector of
 * its element and nothing else: never its text. A navigation, a fetch and an
 * XHR keep the path of their address, the method and the status: never a body
 * or a header. A step of another category keeps its name, no text.
 */
export function scrubBreadcrumb(breadcrumb: Breadcrumb): Breadcrumb | null {
  const category =
    typeof breadcrumb.category === "string" ? breadcrumb.category : "";
  if (category === "console") return null;
  const clean: Breadcrumb = {};
  if (
    typeof breadcrumb.type === "string" &&
    /^[a-z]{1,20}$/.test(breadcrumb.type)
  ) {
    clean.type = breadcrumb.type;
  }
  if (typeof breadcrumb.level === "string" && LEVELS.has(breadcrumb.level)) {
    clean.level = breadcrumb.level;
  }
  if (typeof breadcrumb.timestamp === "number") {
    clean.timestamp = breadcrumb.timestamp;
  }
  if (/^[a-z][a-z0-9._-]{0,39}$/i.test(category)) clean.category = category;
  if (category.startsWith("ui.")) {
    if (typeof breadcrumb.message === "string") {
      clean.message = selectorOnly(breadcrumb.message);
    }
    return clean;
  }
  if (category === "navigation" || category === "history") {
    if (typeof breadcrumb.message === "string") {
      clean.message = scrubUrl(breadcrumb.message);
    }
  }
  const data = asRecord(breadcrumb.data);
  if (data !== undefined) {
    const kept: Record<string, unknown> = {};
    if (category === "navigation") {
      if (typeof data.from === "string") kept.from = scrubUrl(data.from);
      if (typeof data.to === "string") kept.to = scrubUrl(data.to);
    } else if (category === "fetch" || category === "xhr") {
      if (typeof data.url === "string") kept.url = scrubUrl(data.url);
      const method = methodOf(data.method);
      if (method !== undefined) kept.method = method;
      for (const key of NUMBER_KEYS) {
        if (typeof data[key] === "number") kept[key] = data[key];
      }
    }
    if (Object.keys(kept).length > 0) clean.data = kept;
  }
  return clean;
}

export interface BrowserScrubOptions {
  /** Whether the page is the sign-in page: its errors go without message. */
  onSignInScreen: boolean;
}

function scrubExceptions(
  event: ErrorEvent,
  { onSignInScreen }: BrowserScrubOptions,
): ErrorEvent["exception"] {
  const values = event.exception?.values;
  if (values === undefined) return undefined;
  return {
    values: values.map((value) => {
      const clean = { ...value };
      if (onSignInScreen) delete clean.value;
      else if (typeof clean.value === "string") {
        clean.value = scrubText(clean.value);
      }
      if (clean.stacktrace?.frames !== undefined) {
        clean.stacktrace = {
          ...clean.stacktrace,
          frames: clean.stacktrace.frames.map((frame) => {
            const next = { ...frame };
            if (typeof next.filename === "string") {
              next.filename = scrubScriptUrl(next.filename);
            }
            if (typeof next.abs_path === "string") {
              next.abs_path = scrubScriptUrl(next.abs_path);
            }
            // The text of the source, if the SDK read some, and the values.
            delete next.vars;
            delete next.pre_context;
            delete next.context_line;
            delete next.post_context;
            return next;
          }),
        };
      }
      return clean;
    }),
  };
}

const CONTEXTS_KEPT = ["browser", "os", "device", "trace"];

/**
 * The event of the browser, rebuilt from a closed list of fields. The page
 * address is cut to its path; the request keeps nothing else (no header, no
 * cookie, no body); the person is the first name and the short identifier of
 * the device, never an address; the extra data is dropped.
 */
export function scrubBrowserEvent(
  event: ErrorEvent,
  options: BrowserScrubOptions,
): ErrorEvent {
  const clean: ErrorEvent = { type: undefined };
  const copy = [
    "event_id",
    "timestamp",
    "platform",
    "level",
    "release",
    "environment",
    "sdk",
    "debug_meta",
    "fingerprint",
  ] as const;
  for (const key of copy) {
    if (event[key] !== undefined) {
      (clean as unknown as Record<string, unknown>)[key] = event[key];
    }
  }
  if (typeof event.message === "string" && !options.onSignInScreen) {
    clean.message = scrubText(event.message);
  }
  if (typeof event.transaction === "string") {
    clean.transaction = scrubUrl(event.transaction);
  }
  const exception = scrubExceptions(event, options);
  if (exception !== undefined) clean.exception = exception;
  if (typeof event.request?.url === "string") {
    clean.request = { url: scrubUrl(event.request.url) };
  }
  if (event.user !== undefined) {
    const user: Record<string, string> = {};
    if (typeof event.user.id === "string") user.id = event.user.id;
    if (typeof event.user.username === "string") {
      user.username = event.user.username;
    }
    clean.user = user;
  }
  if (event.tags !== undefined) {
    clean.tags = Object.fromEntries(
      Object.entries(event.tags).map(([key, value]) => [
        key,
        typeof value === "string" ? scrubText(value) : value,
      ]),
    );
  }
  if (event.contexts !== undefined) {
    const contexts: Record<string, unknown> = {};
    for (const key of CONTEXTS_KEPT) {
      if (event.contexts[key] !== undefined)
        contexts[key] = event.contexts[key];
    }
    clean.contexts = contexts as ErrorEvent["contexts"];
  }
  if (event.breadcrumbs !== undefined) {
    clean.breadcrumbs = event.breadcrumbs
      .map(scrubBreadcrumb)
      .filter((breadcrumb): breadcrumb is Breadcrumb => breadcrumb !== null);
  }
  return clean;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object"
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The tag that marks an event built by the server's own entry point. */
export const REPORTED_TAG = "app.reported";

/** Fields of an event of the server kept as they are. */
const SERVER_COPIED = [
  "event_id",
  "timestamp",
  "platform",
  "level",
  "release",
  "environment",
  "sdk",
  "debug_meta",
  "fingerprint",
] as const;

const SERVER_TAGS = ["route", REPORTED_TAG];

/**
 * The event of the server, rebuilt from a closed list of fields (ticket
 * #204). The server's entry point (`reportServerFailure`) builds an event
 * whose message is a fixed sentence of the code and whose stack is the stack
 * of the error without its message. Any other event (an error that reached
 * Sentry by another way) loses its message: an error of the database says
 * which value it refused. No request, no header, no cookie, no host name, no
 * module list, no text of the source: the person is the first name and the
 * short identifier of the device the entry point put there.
 */
export function scrubServerEvent(event: ErrorEvent): ErrorEvent {
  const clean: ErrorEvent = { type: undefined };
  for (const key of SERVER_COPIED) {
    if (event[key] !== undefined) {
      (clean as unknown as Record<string, unknown>)[key] = event[key];
    }
  }
  const ours = event.tags?.[REPORTED_TAG] === "1";
  const values = event.exception?.values;
  if (values !== undefined) {
    clean.exception = {
      values: values.map((value) => {
        const next = { ...value };
        if (!ours) delete next.value;
        else if (typeof next.value === "string") {
          next.value = scrubText(next.value);
        }
        if (next.stacktrace?.frames !== undefined) {
          next.stacktrace = {
            ...next.stacktrace,
            frames: next.stacktrace.frames.map((frame) => {
              const frameCopy = { ...frame };
              delete frameCopy.vars;
              delete frameCopy.pre_context;
              delete frameCopy.context_line;
              delete frameCopy.post_context;
              return frameCopy;
            }),
          };
        }
        return next;
      }),
    };
  }
  if (event.tags !== undefined) {
    const tags: Record<string, string> = {};
    for (const key of SERVER_TAGS) {
      const value = event.tags[key];
      if (typeof value === "string") tags[key] = scrubText(value);
    }
    clean.tags = tags;
  }
  if (event.user !== undefined) {
    const user: Record<string, string> = {};
    if (typeof event.user.id === "string") user.id = event.user.id;
    if (typeof event.user.username === "string") {
      user.username = event.user.username;
    }
    clean.user = user;
  }
  const contexts: Record<string, unknown> = {};
  const error = event.contexts?.error;
  if (error !== undefined) contexts.error = error;
  // The trace the error happened on: two identifiers, nothing else.
  const trace = asRecord(event.contexts?.trace);
  if (
    typeof trace?.trace_id === "string" &&
    /^[0-9a-f]{32}$/.test(trace.trace_id) &&
    typeof trace.span_id === "string" &&
    /^[0-9a-f]{16}$/.test(trace.span_id)
  ) {
    contexts.trace = { trace_id: trace.trace_id, span_id: trace.span_id };
  }
  if (Object.keys(contexts).length > 0) {
    clean.contexts = contexts as ErrorEvent["contexts"];
  }
  return clean;
}

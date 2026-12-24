/**
 * The spans of the server on their way to Sentry (ticket #204, traces).
 *
 * There is one tracer provider: the one `registerOTel` of `@vercel/otel`
 * sets up in `src/instrumentation.ts`. Version 11 of the Sentry SDK has no
 * span processor to plug into a provider that is not its own, and a second
 * provider would take the first one's place, so the spans of the routes, of
 * their steps and of their queries (ticket #200) are given a second way out:
 * a span processor, next to the one of Vercel, that sends them to the OTLP
 * endpoint of the Sentry project. Vercel keeps its own, untouched.
 *
 * What goes out is not the span the provider made but a copy of it, rebuilt
 * from a closed list (`cleanSpan`): the events (an exception event carries the
 * message of the error), the links, the message of the status, the resource
 * and every attribute the list does not know are left behind, and every
 * address is cut to its path. The processor holds back a span that ended
 * before the guard has said who made the call, until it does, so that every
 * span of a call carries the first name and the device.
 *
 * Nothing here imports the Sentry SDK. Whatever fails here is swallowed: the
 * spans are never worth a failed call. Server side only.
 */
import type { Context } from "@opentelemetry/api";
import { SpanKind, TraceFlags } from "@opentelemetry/api";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  type ReadableSpan,
  type Span,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { OTLPHttpProtoTraceExporter } from "@vercel/otel";

import { methodOf, scrubUrl } from "@/lib/monitoring/scrub";
import { shortName, spanName } from "@/lib/monitoring/scrub-telemetry";

import {
  awaitsIdentity,
  identityOf,
  onCallChange,
  type CallIdentity,
} from "./call-registry";

/** The longest text of a query kept on a span: the one `traced-pool` writes. */
const MAX_QUERY_ATTRIBUTE = 501;

const IDENTIFIER = /^[\w$.-]{1,64}$/;
const CODE = /^\w{1,40}$/;
const DEVICE = /^[0-9a-f]{8}$/;
const WORD = /^[a-z][a-z_]{0,39}$/;
const TYPE = /^[\w.]{1,64}$/;
const FACT_NUMBERS = new Set([
  "schema",
  "received",
  "applied",
  "conflicts",
  "rejected",
  "rows",
  "from",
  "to",
]);

type Value = string | number | boolean;

function finite(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value)
    ? value
    : undefined;
}

function matching(value: unknown, pattern: RegExp): string | undefined {
  return typeof value === "string" && pattern.test(value) ? value : undefined;
}

/** Where an address of any kind goes: as a path, under `url.path`. */
const ADDRESS_KEYS = ["url.full", "http.url", "http.target", "url.path"];

/**
 * The attributes of a span, rebuilt from the closed list: what the routes of
 * the API, their steps and the queries of the pool set (ticket #200), what
 * Next.js sets on the spans of a request, and nothing else.
 */
export function cleanAttributes(
  source: Record<string, unknown>,
  name: string,
): Record<string, Value> {
  const clean: Record<string, Value> = {};
  const put = (key: string, value: Value | undefined) => {
    if (value !== undefined) clean[key] = value;
  };
  for (const [key, value] of Object.entries(source)) {
    switch (key) {
      case "http.method":
      case "http.request.method":
        put(key, methodOf(value));
        break;
      case "http.status_code":
      case "http.response.status_code":
      case "db.response.returned_rows":
        put(key, finite(value));
        break;
      case "http.route":
      case "next.route":
      case "app.route":
        put(key, typeof value === "string" ? scrubUrl(value) : undefined);
        break;
      case "next.span_name":
        put(key, typeof value === "string" ? spanName(value) : undefined);
        break;
      case "next.span_type":
        put(key, matching(value, TYPE));
        break;
      case "app.member":
        put(key, typeof value === "string" ? shortName(value) : undefined);
        break;
      case "app.device":
        put(key, matching(value, DEVICE));
        break;
      case "app.result":
        put(key, matching(value, WORD));
        break;
      case "app.more":
        put(key, typeof value === "boolean" ? value : undefined);
        break;
      case "error.type":
        put(key, matching(value, IDENTIFIER));
        break;
      case "db.system.name":
        put(key, value === "postgresql" ? value : undefined);
        break;
      case "db.response.status_code":
        put(key, matching(value, CODE));
        break;
      case "db.query.text":
        // Exactly what `traced-pool` wrote: the text of the code, `$1` where
        // a value goes. Only on the spans that wrote it.
        put(
          key,
          typeof value === "string" &&
            name.startsWith("pg ") &&
            value.length <= MAX_QUERY_ATTRIBUTE
            ? value
            : undefined,
        );
        break;
      default:
        if (key.startsWith("app.") && FACT_NUMBERS.has(key.slice(4))) {
          put(key, finite(value));
        }
    }
  }
  for (const key of ADDRESS_KEYS) {
    const address = source[key];
    if (typeof address === "string") {
      clean["url.path"] = scrubUrl(address);
      break;
    }
  }
  return clean;
}

/**
 * Who a span was made by, read when it ended (`IdentifyingProcessor`): the
 * registry is by trace, and a trace is shared by the calls of a page view, so
 * what it says at export time may be about a later call.
 */
const identityAtEnd = new WeakMap<object, CallIdentity>();

/** The two things a span says of the person: from when it ended, or the registry. */
function identityAttributes(
  span: ReadableSpan,
  traceId: string,
): Record<string, Value> {
  const identity = identityAtEnd.get(span) ?? identityOf(traceId);
  const clean: Record<string, Value> = {};
  if (identity?.member !== undefined) {
    clean["user.name"] = shortName(identity.member);
    clean["app.member"] = shortName(identity.member);
  }
  if (identity?.device !== undefined && DEVICE.test(identity.device)) {
    clean["user.id"] = identity.device;
    clean["app.device"] = identity.device;
  }
  return clean;
}

/** The environment the SDK names (`environment` of `Sentry.init`). */
export const SENTRY_ENVIRONMENT = "production";

/** A commit: the name of the release, as `VERCEL_GIT_COMMIT_SHA` gives it. */
const RELEASE = /^[0-9a-f]{7,64}$/;

/**
 * The release of the spans, with the same value as the SDK: the commit of the
 * deployment (`next.config.ts`, `release.name`). Read from the environment,
 * and left out when it is not a commit: no value is made up.
 *
 * Sentry reads it from the attribute `sentry.release` of a span, and ignores
 * `service.version` as a resource attribute (reference of Sentry for
 * OpenTelemetry, "Rules"). The environment goes the other way: it is mapped
 * from the resource attribute `deployment.environment.name`, and a span
 * attribute is not needed.
 */
export function releaseOf(
  env: Record<string, string | undefined> = process.env,
): string | undefined {
  return matching(env.VERCEL_GIT_COMMIT_SHA, RELEASE);
}

/** The resource of the spans: the service and its environment, nothing of the machine. */
export function resourceOf() {
  return resourceFromAttributes({
    "service.name": "courses",
    "deployment.environment.name": SENTRY_ENVIRONMENT,
  });
}

/**
 * Made once, and handed to every copy: the OTLP exporter groups the spans of
 * a request by the identity of their resource object, so a resource per span
 * would make a `resourceSpans` per span. The environment does not change
 * during the life of the process.
 */
let shared:
  { resource: ReturnType<typeof resourceOf>; release?: string } | undefined;

function sharedResource() {
  shared ??= { resource: resourceOf(), release: releaseOf() };
  return shared;
}

/**
 * A copy of a span for Sentry, rebuilt from a closed list: ids, name, kind,
 * times, status without its message, and the attributes of `cleanAttributes`
 * with the identity of the call and the release. No event, no link, no
 * resource but the service and its environment.
 */
export function cleanSpan(span: ReadableSpan): ReadableSpan {
  const context = span.spanContext();
  const name = spanName(span.name);
  const attributes = {
    ...cleanAttributes(span.attributes, name),
    ...identityAttributes(span, context.traceId),
  };
  const { resource, release } = sharedResource();
  if (release !== undefined) attributes["sentry.release"] = release;
  const scope = span.instrumentationScope;
  const parent = span.parentSpanContext;
  return {
    name,
    kind: span.kind ?? SpanKind.INTERNAL,
    spanContext: () => ({
      traceId: context.traceId,
      spanId: context.spanId,
      traceFlags: context.traceFlags ?? TraceFlags.SAMPLED,
    }),
    parentSpanContext:
      parent === undefined
        ? undefined
        : {
            traceId: parent.traceId,
            spanId: parent.spanId,
            traceFlags: parent.traceFlags ?? TraceFlags.SAMPLED,
          },
    startTime: span.startTime,
    endTime: span.endTime,
    duration: span.duration,
    status: { code: span.status.code },
    attributes,
    links: [],
    events: [],
    ended: true,
    resource,
    instrumentationScope: {
      name: matching(scope?.name, /^[\w@./-]{1,60}$/) ?? "courses",
    },
    droppedAttributesCount: 0,
    droppedEventsCount: 0,
    droppedLinksCount: 0,
  };
}

/** The address and the key of the OTLP traces endpoint of a project. */
export function otlpTracesEndpoint(
  dsn: string,
): { url: string; headers: Record<string, string> } | undefined {
  try {
    const parsed = new URL(dsn);
    const segments = parsed.pathname.split("/").filter(Boolean);
    const projectId = segments.pop();
    if (!projectId || !parsed.username) return undefined;
    const base = segments.length > 0 ? `/${segments.join("/")}` : "";
    return {
      url: `${parsed.protocol}//${parsed.host}${base}/api/${projectId}/integration/otlp/v1/traces/`,
      headers: {
        "X-Sentry-Auth": `Sentry sentry_version=7, sentry_key=${parsed.username}`,
      },
    };
  } catch {
    return undefined;
  }
}

/**
 * Hands the inner exporter copies of the spans (`cleanSpan`), and none of the
 * spans that are the exporter's own requests to Sentry.
 */
export class CleaningExporter implements SpanExporter {
  constructor(
    private readonly inner: SpanExporter,
    private readonly ownHost?: string,
  ) {}

  export(
    spans: ReadableSpan[],
    done: Parameters<SpanExporter["export"]>[1],
  ): void {
    let clean: ReadableSpan[];
    try {
      clean = [];
      for (const span of spans) {
        // One span that cannot be cleaned is lost alone, not with its batch.
        try {
          if (!this.isOwnRequest(span)) clean.push(cleanSpan(span));
        } catch {
          // Skipped.
        }
      }
    } catch {
      done({ code: FAILED });
      return;
    }
    if (clean.length === 0) {
      done({ code: SUCCESS });
      return;
    }
    this.inner.export(clean, done);
  }

  shutdown(): Promise<void> {
    return this.inner.shutdown();
  }

  forceFlush(): Promise<void> {
    return this.inner.forceFlush?.() ?? Promise.resolve();
  }

  /** A span of a request to the Sentry host: not worth a span of its own. */
  private isOwnRequest(span: ReadableSpan): boolean {
    if (this.ownHost === undefined) return false;
    for (const key of ADDRESS_KEYS) {
      const address = span.attributes[key];
      if (typeof address !== "string") continue;
      try {
        if (new URL(address).host === this.ownHost) return true;
      } catch {
        // Not an address: not a request to the host.
      }
    }
    return false;
  }
}

/** The codes of `ExportResultCode` of OpenTelemetry. */
const SUCCESS = 0;
const FAILED = 1;

/** How long a span waits for the guard to name the person, at most. */
export const IDENTITY_WAIT_MS = 10_000;
const MAX_PENDING = 200;

/**
 * Passes the spans to the processor behind it, except those that end while
 * their call does not know yet who made it: they wait for the guard (or for
 * the end of the call, which may never name anybody: a refused request), and
 * go then. Flushing and shutting down let everything go.
 */
export class IdentifyingProcessor implements SpanProcessor {
  private readonly pending = new Map<string, ReadableSpan[]>();
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly stopListening: () => void;

  constructor(private readonly next: SpanProcessor) {
    this.stopListening = onCallChange((traceId) => {
      if (!awaitsIdentity(traceId)) this.release(traceId);
    });
  }

  onStart(span: Span, parentContext: Context): void {
    this.next.onStart(span, parentContext);
  }

  onEnd(span: ReadableSpan): void {
    try {
      const traceId = span.spanContext().traceId;
      if (!awaitsIdentity(traceId)) {
        this.pass(span);
        return;
      }
      const waiting = this.pending.get(traceId) ?? [];
      if (waiting.length >= MAX_PENDING) {
        this.pass(span);
        return;
      }
      waiting.push(span);
      this.pending.set(traceId, waiting);
      if (!this.timers.has(traceId)) {
        const timer = setTimeout(() => this.release(traceId), IDENTITY_WAIT_MS);
        timer.unref?.();
        this.timers.set(traceId, timer);
      }
    } catch {
      // A span lost is not worth a failed call.
    }
  }

  /** Lets the spans of a call go to the processor behind. */
  release(traceId: string): void {
    const timer = this.timers.get(traceId);
    if (timer !== undefined) clearTimeout(timer);
    this.timers.delete(traceId);
    const waiting = this.pending.get(traceId);
    this.pending.delete(traceId);
    for (const span of waiting ?? []) this.pass(span);
  }

  /** Hands a span on, with the name of the person as it is now. */
  private pass(span: ReadableSpan): void {
    try {
      const identity = identityOf(span.spanContext().traceId);
      if (identity !== undefined) identityAtEnd.set(span, { ...identity });
      this.next.onEnd(span);
    } catch {
      // A span lost is not worth a failed call.
    }
  }

  private releaseAll(): void {
    for (const traceId of [...this.pending.keys()]) this.release(traceId);
  }

  forceFlush(): Promise<void> {
    this.releaseAll();
    return this.next.forceFlush();
  }

  shutdown(): Promise<void> {
    this.stopListening();
    this.releaseAll();
    return this.next.shutdown();
  }
}

let processor: IdentifyingProcessor | undefined;

/**
 * Sends what the processor holds, now. Called after the answer of a call; a
 * flush that fails or takes long is given up, never awaited by the answer.
 */
export async function flushSpans(): Promise<void> {
  try {
    await processor?.forceFlush();
  } catch {
    // The spans lost are not worth a failed call.
  }
}

/**
 * The span processor for Sentry, or `undefined` when the project address
 * cannot be read. Given to `registerOTel` next to the processors of Vercel.
 */
export function createSentrySpanProcessor(
  dsn: string,
): SpanProcessor | undefined {
  const endpoint = otlpTracesEndpoint(dsn);
  if (endpoint === undefined) return undefined;
  let host: string | undefined;
  try {
    host = new URL(endpoint.url).host;
  } catch {
    host = undefined;
  }
  const exporter = new CleaningExporter(
    new OTLPHttpProtoTraceExporter({
      url: endpoint.url,
      headers: endpoint.headers,
      timeoutMillis: 5000,
    }),
    host,
  );
  processor = new IdentifyingProcessor(
    new BatchSpanProcessor(exporter, { exportTimeoutMillis: 5000 }),
  );
  return processor;
}

/** For the tests. */
export function resetSpanProcessor(): void {
  processor = undefined;
  shared = undefined;
}

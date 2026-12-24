import { SpanKind, SpanStatusCode } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
  type SpanExporter,
} from "@opentelemetry/sdk-trace-base";
import * as Sentry from "@sentry/nextjs";
import { OTLPHttpProtoTraceExporter } from "@vercel/otel";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { beginCall, endCall, identifyCall } from "./call-registry";
import {
  resetSpanProcessor,
  CleaningExporter,
  IDENTITY_WAIT_MS,
  IdentifyingProcessor,
  cleanAttributes,
  cleanSpan,
  otlpTracesEndpoint,
} from "./sentry-spans";

// Fictional data only: `example.test` addresses, a made-up token and DSN.
const TOKEN = "k3J9xQ2mZ7vL1pR8tY5wN4cB6dF0gH2a";
const EMAIL = "camille@example.test";
const DSN = "https://publickey@o0.ingest.example.test/42";

function makeSpan(
  name: string,
  attributes: Record<string, unknown> = {},
  options: {
    kind?: SpanKind;
    error?: boolean;
    exception?: boolean;
  } = {},
): ReadableSpan {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const span = provider
    .getTracer("courses")
    .startSpan(name, { kind: options.kind ?? SpanKind.SERVER });
  span.setAttributes(attributes as never);
  if (options.exception) {
    span.recordException(new Error(`Key (email)=(${EMAIL}) already exists`));
  }
  if (options.error) {
    span.setStatus({
      code: SpanStatusCode.ERROR,
      message: `Key (email)=(${EMAIL}) already exists`,
    });
  }
  span.end();
  return exporter.getFinishedSpans()[0]!;
}

describe("otlpTracesEndpoint", () => {
  it("is the endpoint the SDK itself builds from the same address", () => {
    for (const dsn of [
      DSN,
      "https://publickey@o0.ingest.example.test/42",
      "https://publickey:secret@o0.ingest.example.test:8443/relay/42",
      "http://publickey@localhost:9000/1",
    ]) {
      expect(otlpTracesEndpoint(dsn)).toEqual(
        Sentry.getOtlpTracesEndpoint(dsn),
      );
    }
  });

  it("is nothing for an address that is not one", () => {
    for (const dsn of [
      "",
      "not an address",
      "https://o0.ingest.example.test/1",
    ]) {
      expect(otlpTracesEndpoint(dsn)).toBeUndefined();
    }
  });
});

describe("cleanAttributes", () => {
  it("keeps what Next.js, the routes, their steps and the pool set", () => {
    const clean = cleanAttributes(
      {
        "http.method": "POST",
        "http.status_code": 200,
        "http.response.status_code": 200,
        "http.route": "/api/sync/push",
        "next.route": "/api/sync/push",
        "next.span_type": "BaseServer.handleRequest",
        "next.span_name": "POST /api/sync/push",
        "app.route": "sync/push",
        "app.member": "Camille",
        "app.device": "3fa9c1d2",
        "app.result": "accepted",
        "app.received": 4,
        "app.applied": 3,
        "app.conflicts": 1,
        "app.rejected": 0,
        "app.rows": 2,
        "app.from": 10,
        "app.to": 12,
        "app.schema": 3,
        "app.more": false,
        "error.type": "DatabaseError",
        "db.system.name": "postgresql",
        "db.response.status_code": "23505",
        "db.response.returned_rows": 1,
        "db.query.text": "select id from meal where id = $1",
      },
      "pg select",
    );

    expect(Object.keys(clean).sort()).toEqual(
      [
        "http.method",
        "http.status_code",
        "http.response.status_code",
        "http.route",
        "next.route",
        "next.span_type",
        "next.span_name",
        "app.route",
        "app.member",
        "app.device",
        "app.result",
        "app.received",
        "app.applied",
        "app.conflicts",
        "app.rejected",
        "app.rows",
        "app.from",
        "app.to",
        "app.schema",
        "app.more",
        "error.type",
        "db.system.name",
        "db.response.status_code",
        "db.response.returned_rows",
        "db.query.text",
      ].sort(),
    );
    expect(clean["db.query.text"]).toBe("select id from meal where id = $1");
  });

  it("keeps the text of a query as the code wrote it, and only on a span of the pool", () => {
    const text = "update meal set note = $1 where id = $2";

    expect(cleanAttributes({ "db.query.text": text }, "pg update")).toEqual({
      "db.query.text": text,
    });
    expect(cleanAttributes({ "db.query.text": text }, "GET /x")).toEqual({});
    expect(
      cleanAttributes({ "db.query.text": "x".repeat(502) }, "pg select"),
    ).toEqual({});
  });

  it("cuts every address to its path, whichever attribute it came in", () => {
    for (const key of ["http.url", "url.full", "http.target"]) {
      const clean = cleanAttributes(
        {
          [key]: `https://app.example.test/connexion?code=123456&email=${EMAIL}#jeton=${TOKEN}`,
        },
        "GET /connexion",
      );

      expect(clean).toEqual({ "url.path": "/connexion" });
    }
  });

  it("drops the headers, the cookies, the bodies, the host, the agent and the query", () => {
    const clean = cleanAttributes(
      {
        "http.user_agent": "Mozilla/5.0",
        "user_agent.original": "Mozilla/5.0",
        "http.host": "app.example.test",
        "http.request.header.cookie": "session=abc",
        "http.request.header.authorization": `Bearer ${TOKEN}`,
        "http.response.header.set-cookie": "session=abc",
        "http.request.body": '{"dish":"Poulet"}',
        "url.query": `token=${TOKEN}`,
        "net.peer.name": "203.0.113.7",
        "client.address": "203.0.113.7",
        "server.address": "machine-17",
        "operation.name": `POST ${EMAIL}`,
        "resource.name": "POST /api/sync/push?x=1",
        "db.statement": `select * from t where email = '${EMAIL}'`,
        "db.query.parameter.1": EMAIL,
        "process.command_args": "--token abc",
        "vercel.request_id": "abc",
        "exception.message": EMAIL,
        "app.email": EMAIL,
        "app.dish": "Gratin",
      },
      "pg select",
    );

    expect(clean).toEqual({});
  });

  it("keeps only values of the right shape", () => {
    const clean = cleanAttributes(
      {
        "http.method": `GET ${EMAIL}`,
        "http.status_code": "200",
        "next.span_type": `x ${EMAIL}`,
        "app.device": EMAIL,
        "app.result": `accepted ${EMAIL}`,
        "app.received": "4",
        "app.more": "no",
        "error.type": `Error: ${EMAIL}`,
        "db.system.name": "mysql",
        "db.response.status_code": `23505 ${TOKEN}`,
        "app.rows": Number.NaN,
      },
      "pg select",
    );

    expect(clean).toEqual({});
  });
});

describe("cleanSpan", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    resetSpanProcessor();
  });

  it("gives the spans the release of the SDK in `sentry.release`, and the environment as a resource attribute", () => {
    vi.stubEnv(
      "VERCEL_GIT_COMMIT_SHA",
      "3f9a1c0d7b2e4a5f8c6d1e0b9a8f7e6d5c4b3a29",
    );

    const clean = cleanSpan(makeSpan("api sync/pull", {}));

    expect(clean.resource.attributes).toEqual({
      "service.name": "courses",
      "deployment.environment.name": "production",
    });
    expect(clean.attributes["sentry.release"]).toBe(
      "3f9a1c0d7b2e4a5f8c6d1e0b9a8f7e6d5c4b3a29",
    );
    // Not read by Sentry, so not sent: the version of the service, and the
    // environment as an attribute of a span.
    expect(clean.resource.attributes).not.toHaveProperty("service.version");
    expect(clean.attributes).not.toHaveProperty("sentry.environment");
  });

  it("makes no release up: none, or a value that is not a commit, leaves it out", () => {
    for (const value of [
      undefined,
      "",
      "main",
      `v1 ${EMAIL}`,
      "g".repeat(40),
    ]) {
      resetSpanProcessor();
      vi.stubEnv("VERCEL_GIT_COMMIT_SHA", value as string);
      const clean = cleanSpan(makeSpan("api sync/pull", {}));

      expect(clean.attributes).not.toHaveProperty("sentry.release");
      expect(clean.resource.attributes).toEqual({
        "service.name": "courses",
        "deployment.environment.name": "production",
      });
    }
  });

  it("hands every copy the same resource object, so that a request has one `resourceSpans`", () => {
    const first = cleanSpan(makeSpan("api sync/pull", {}));
    const second = cleanSpan(makeSpan("pg select", {}));

    expect(second.resource).toBe(first.resource);
  });

  it("rebuilds the span: no event, no link, no message, only the name of the service", () => {
    const span = makeSpan(
      "api auth/verify",
      { "app.route": "auth/verify", "app.result": "refused" },
      { error: true, exception: true },
    );
    expect(span.events.length).toBeGreaterThan(0);
    expect(span.status.message).toContain(EMAIL);

    const clean = cleanSpan(span);

    expect(clean.events).toEqual([]);
    expect(clean.links).toEqual([]);
    expect(clean.status).toEqual({ code: SpanStatusCode.ERROR });
    expect(clean.resource.attributes).toEqual({
      "service.name": "courses",
      "deployment.environment.name": "production",
    });
    expect(clean.spanContext().traceId).toBe(span.spanContext().traceId);
    expect(clean.spanContext().spanId).toBe(span.spanContext().spanId);
    expect(clean.startTime).toEqual(span.startTime);
    expect(clean.endTime).toEqual(span.endTime);
    expect(clean.name).toBe("api auth/verify");
    expect(JSON.stringify(clean)).not.toContain(EMAIL);
  });

  it("names the span like a step, and the scope by its name only", () => {
    const span = makeSpan(
      `GET https://app.example.test/api/sync/pull?c=${TOKEN}`,
    );

    const clean = cleanSpan(span);

    expect(clean.name).toBe("GET /api/sync/pull");
    expect(clean.instrumentationScope).toEqual({ name: "courses" });
  });

  it("names the person, from the registry of the calls, on every span of the call", () => {
    const span = makeSpan("pg select", { "db.system.name": "postgresql" });
    const traceId = span.spanContext().traceId;
    beginCall(traceId);
    identifyCall(traceId, { member: "Camille", device: "3fa9c1d2" });

    const clean = cleanSpan(span);

    expect(clean.attributes).toMatchObject({
      "user.id": "3fa9c1d2",
      "user.name": "Camille",
      "app.member": "Camille",
      "app.device": "3fa9c1d2",
      "db.system.name": "postgresql",
    });
    endCall(traceId);
  });

  it("names nobody for a span that belongs to no call", () => {
    const clean = cleanSpan(makeSpan("render route (app) /courses"));

    expect(clean.attributes).toEqual({});
  });
});

/** How many messages of field `field` a protobuf message holds at its top level. */
function topLevelMessages(buffer: Buffer, field: number): number {
  let position = 0;
  let count = 0;
  const varint = () => {
    let result = 0;
    let shift = 0;
    for (;;) {
      const byte = buffer[position++]!;
      result += (byte & 0x7f) * 2 ** shift;
      if (!(byte & 0x80)) return result;
      shift += 7;
    }
  };
  while (position < buffer.length) {
    const key = varint();
    if ((key & 7) !== 2) throw new Error("unexpected wire type");
    const length = varint();
    if (key >> 3 === field) count += 1;
    position += length;
  }
  return count;
}

describe("CleaningExporter, on the wire", () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    fetchMock.mockResolvedValue(new Response(null, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function exportThroughTheWire(spans: ReadableSpan[]) {
    const endpoint = otlpTracesEndpoint(DSN)!;
    const exporter = new CleaningExporter(
      new OTLPHttpProtoTraceExporter({
        url: endpoint.url,
        headers: endpoint.headers,
      }),
    );
    return new Promise<void>((resolve) => {
      exporter.export(spans, () => resolve());
    });
  }

  it("sends to the OTLP endpoint of the project with the public key, and nothing that was cleaned", async () => {
    const dirty = makeSpan(
      "POST /api/auth/verify",
      {
        "http.method": "POST",
        "http.url": `https://app.example.test/api/auth/verify?token=${TOKEN}#jeton=${TOKEN}`,
        "http.user_agent": "Mozilla/5.0 Camille-phone",
        "http.request.header.cookie": "session=SESSIONCOOKIE",
        "http.request.body": "BODYOFTHEREQUEST",
        "db.statement": `select * from t where email = '${EMAIL}'`,
        "app.email": EMAIL,
        "vercel.deployment": "VERCELSECRET",
      },
      { error: true, exception: true },
    );

    await exportThroughTheWire([dirty]);

    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(
      "https://o0.ingest.example.test/api/42/integration/otlp/v1/traces/",
    );
    expect(
      (init.headers as Record<string, string> | Headers) instanceof Headers
        ? (init.headers as Headers).get("X-Sentry-Auth")
        : (init.headers as Record<string, string>)["X-Sentry-Auth"],
    ).toContain("sentry_key=publickey");
    const body = Buffer.from(init.body as ArrayBuffer).toString("latin1");
    expect(body).toContain("POST /api/auth/verify");
    expect(body).toContain("/api/auth/verify");
    for (const forbidden of [
      EMAIL,
      "example.test",
      TOKEN,
      "jeton",
      "Mozilla",
      "Camille-phone",
      "SESSIONCOOKIE",
      "BODYOFTHEREQUEST",
      "VERCELSECRET",
      "already exists",
      "exception",
    ]) {
      expect(body).not.toContain(forbidden);
    }
  });

  it("groups the spans of a request under one resource, with the environment", async () => {
    await exportThroughTheWire([
      makeSpan("api sync/pull", {}),
      makeSpan("sync session", {}),
      makeSpan("pg select", {}),
    ]);

    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = Buffer.from(init.body as ArrayBuffer);
    expect(topLevelMessages(body, 1)).toBe(1);
    expect(body.toString("latin1")).toContain("deployment.environment.name");
    expect(body.toString("latin1")).not.toContain("service.version");
  });

  it("does not send a span of its own request to Sentry", async () => {
    const own = makeSpan("POST", {
      "http.url":
        "https://o0.ingest.example.test/api/42/integration/otlp/v1/traces/",
    });
    const endpoint = otlpTracesEndpoint(DSN)!;
    const inner: SpanExporter = {
      export: vi.fn(),
      shutdown: async () => {},
    };
    const exporter = new CleaningExporter(inner, new URL(endpoint.url).host);
    const done = vi.fn();

    exporter.export([own], done);

    expect(inner.export).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith({ code: 0 });
  });

  it("loses a span that cannot be cleaned alone, not its batch", () => {
    const inner: SpanExporter = {
      export: vi.fn(),
      shutdown: async () => {},
    };
    const exporter = new CleaningExporter(inner);
    const done = vi.fn();

    exporter.export(
      [null as unknown as ReadableSpan, makeSpan("pg select")],
      done,
    );

    expect(inner.export).toHaveBeenCalledTimes(1);
    const sent = (inner.export as ReturnType<typeof vi.fn>).mock
      .calls[0]![0] as ReadableSpan[];
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when nothing can be cleaned", () => {
    const inner: SpanExporter = {
      export: vi.fn(),
      shutdown: async () => {},
    };
    const exporter = new CleaningExporter(inner);
    const done = vi.fn();

    exporter.export([null as unknown as ReadableSpan], done);

    expect(inner.export).not.toHaveBeenCalled();
    expect(done).toHaveBeenCalledWith({ code: 0 });
  });
});

describe("IdentifyingProcessor", () => {
  function setup() {
    const ended: ReadableSpan[] = [];
    const next = {
      onStart: vi.fn(),
      onEnd: (span: ReadableSpan) => {
        ended.push(span);
      },
      forceFlush: vi.fn(async () => {}),
      shutdown: vi.fn(async () => {}),
    };
    const processor = new IdentifyingProcessor(next);
    return { processor, ended, next };
  }

  afterEach(() => {
    vi.useRealTimers();
  });

  it("passes a span of no call straight on", () => {
    const { processor, ended } = setup();
    const span = makeSpan("render route (app) /courses");

    processor.onEnd(span);

    expect(ended).toEqual([span]);
  });

  it("holds a span that ends before the guard names the person, and lets it go when it does", () => {
    const { processor, ended } = setup();
    const span = makeSpan("sync session");
    const traceId = span.spanContext().traceId;
    beginCall(traceId);

    processor.onEnd(span);
    expect(ended).toEqual([]);

    identifyCall(traceId, { member: "Camille" });
    expect(ended).toEqual([span]);
    endCall(traceId);
  });

  it("lets the spans of a call go when it ends without naming anybody", () => {
    const { processor, ended } = setup();
    const span = makeSpan("auth connect");
    const traceId = span.spanContext().traceId;
    beginCall(traceId);

    processor.onEnd(span);
    expect(ended).toEqual([]);
    endCall(traceId);

    expect(ended).toEqual([span]);
  });

  it("lets a span go after the wait, whatever happens to the call", () => {
    vi.useFakeTimers();
    const { processor, ended } = setup();
    const span = makeSpan("sync session");
    const traceId = span.spanContext().traceId;
    beginCall(traceId);
    processor.onEnd(span);

    vi.advanceTimersByTime(IDENTITY_WAIT_MS + 1);

    expect(ended).toEqual([span]);
    endCall(traceId);
  });

  it("lets everything go when flushed, and when shut down", async () => {
    const { processor, ended, next } = setup();
    const first = makeSpan("a");
    const second = makeSpan("b");
    beginCall(first.spanContext().traceId);
    beginCall(second.spanContext().traceId);
    processor.onEnd(first);
    processor.onEnd(second);

    await processor.forceFlush();

    expect(ended).toEqual([first, second]);
    expect(next.forceFlush).toHaveBeenCalled();
    await processor.shutdown();
    expect(next.shutdown).toHaveBeenCalled();
    endCall(first.spanContext().traceId);
    endCall(second.spanContext().traceId);
  });

  it("never throws, whatever it is given", () => {
    const { processor } = setup();

    expect(() =>
      processor.onEnd(null as unknown as ReadableSpan),
    ).not.toThrow();
  });
});

describe("IdentifyingProcessor, spans of a shared trace", () => {
  it("names a span by the person of its call as it ended, not as the registry says later", () => {
    const exporter = new InMemorySpanExporter();
    const processor = new IdentifyingProcessor(
      new SimpleSpanProcessor(exporter),
    );
    const span = makeSpan("api sync/pull");
    const traceId = span.spanContext().traceId;

    beginCall(traceId);
    identifyCall(traceId, { member: "Camille", device: "3fa9c1d2" });
    processor.onEnd(span);
    // Another call of the same page view, by somebody else, comes after.
    endCall(traceId);
    beginCall(traceId);
    identifyCall(traceId, { member: "Dominique", device: "9c8b7a6f" });

    const [sent] = exporter.getFinishedSpans();
    const clean = cleanSpan(sent!);
    expect(clean.attributes["user.name"]).toBe("Camille");
    expect(clean.attributes["user.id"]).toBe("3fa9c1d2");
    endCall(traceId);
    void processor.shutdown();
  });
});

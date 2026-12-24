import { describe, expect, it } from "vitest";

import {
  GENERATION_ATTRIBUTE,
  MAX_LOG_MESSAGE,
  consoleLogMessage,
  dropOutdatedTelemetry,
  holdsAnError,
  scrubBrowserLog,
  scrubBrowserSpan,
  scrubServerLog,
  spanName,
} from "./scrub-telemetry";

// Fictional data only: `example.test` addresses, a made-up token.
const TOKEN = "k3J9xQ2mZ7vL1pR8tY5wN4cB6dF0gH2a";
const EMAIL = "camille@example.test";

function streamed(attributes: Record<string, unknown>, name = "/courses") {
  return {
    trace_id: "0af7651916cd43dd8448eb211c80319c",
    span_id: "b7ad6b7169203331",
    parent_span_id: "00f067aa0ba902b7",
    name,
    start_timestamp: 1_700_000_000.1,
    end_timestamp: 1_700_000_000.9,
    status: "ok" as const,
    is_segment: false,
    attributes,
    links: [{ trace_id: "x", span_id: "y", attributes: { email: EMAIL } }],
  };
}

describe("spanName", () => {
  it("keeps the names the code gives", () => {
    for (const name of [
      "pg select",
      "api sync/push",
      "sync pull",
      "auth mail send",
    ]) {
      expect(spanName(name)).toBe(name);
    }
  });

  it("keeps the method and the path of a name made of a method and an address", () => {
    expect(spanName("GET /api/sync/pull?cursor=12#x")).toBe(
      "GET /api/sync/pull",
    );
    expect(
      spanName(`fetch POST https://api.example.test/emails?to=${EMAIL}`),
    ).toBe("fetch POST /emails");
  });

  it("cleans a name before cutting it, so that nothing straddles the cut", () => {
    const address = `${"x".repeat(60)} jean.dupont@example.test`;

    expect(spanName(address)).not.toContain("jean");
    const token = `${"a".repeat(50)}${TOKEN}`;
    expect(spanName(`render ${token}`)).not.toContain("aaaaaaaaaa");
    expect(spanName("x".repeat(500)).length).toBeLessThanOrEqual(80);
  });

  it("cleans any other name like the message of an error", () => {
    const name = spanName(`render ${EMAIL} jeton=${TOKEN} ${TOKEN}`);

    for (const forbidden of [EMAIL, TOKEN]) {
      expect(name).not.toContain(forbidden);
    }
  });

  it("never fails on what is not a text", () => {
    expect(spanName(undefined)).toBe("span");
    expect(spanName(12)).toBe("span");
  });
});

describe("scrubBrowserSpan", () => {
  it("rebuilds the span from a closed list and drops every other field", () => {
    const span = streamed({
      "sentry.op": "pageload",
      "sentry.origin": "auto.pageload.nextjs.app_router_instrumentation",
      "sentry.source": "route",
      "sentry.sdk.name": "sentry.javascript.nextjs",
      "http.request.method": "GET",
      "http.response.status_code": 200,
      "browser.web_vital.lcp.value": 1234.5,
      "user.id": "3fa9c1d2",
      "user.name": "Camille",
    });

    const clean = scrubBrowserSpan(span, { generation: 0 });

    expect(clean).toEqual({
      trace_id: span.trace_id,
      span_id: span.span_id,
      parent_span_id: span.parent_span_id,
      name: "/courses",
      start_timestamp: span.start_timestamp,
      end_timestamp: span.end_timestamp,
      status: "ok",
      is_segment: false,
      attributes: {
        "sentry.op": "pageload",
        "sentry.origin": "auto.pageload.nextjs.app_router_instrumentation",
        "sentry.source": "route",
        "sentry.sdk.name": "sentry.javascript.nextjs",
        "http.request.method": "GET",
        "http.response.status_code": 200,
        "browser.web_vital.lcp.value": 1234.5,
        "user.id": "3fa9c1d2",
        "user.name": "Camille",
        [GENERATION_ATTRIBUTE]: 0,
      },
    });
  });

  it("drops the links, which carry attributes of their own", () => {
    const clean = scrubBrowserSpan(streamed({}), { generation: 0 });

    expect(clean).not.toHaveProperty("links");
    expect(JSON.stringify(clean)).not.toContain(EMAIL);
  });

  it("cuts every address to its path, whichever attribute it came in", () => {
    for (const key of ["url.full", "http.url", "url", "http.target"]) {
      const clean = scrubBrowserSpan(
        streamed({
          [key]: `https://app.example.test/connexion?code=123456&token=${TOKEN}#jeton=${TOKEN}`,
        }),
        { generation: 0 },
      );

      expect(clean.attributes["url.path"]).toBe("/connexion");
      const text = JSON.stringify(clean);
      for (const forbidden of ["123456", TOKEN, "jeton", "app.example.test"]) {
        expect(text).not.toContain(forbidden);
      }
    }
  });

  it("drops the query, the fragment, the headers, the bodies, the cookies and the e-mail", () => {
    const clean = scrubBrowserSpan(
      streamed({
        "url.query": `token=${TOKEN}`,
        "url.fragment": `jeton=${TOKEN}`,
        "http.query": "q=lait",
        "http.request.header.cookie": "session=abc",
        "http.response.header.set-cookie": "session=abc",
        "http.request.body": '{"dish":"Poulet"}',
        "http.response.body": '{"rows":[]}',
        "user.email": EMAIL,
        "user.ip_address": "203.0.113.7",
        "user_agent.original": "Mozilla/5.0",
        "server.address": "app.example.test",
        "sentry.sdk.integrations": ["BrowserTracing"],
        "app.dish": "Gratin",
      }),
      { generation: 0 },
    );

    expect(Object.keys(clean.attributes)).toEqual([GENERATION_ATTRIBUTE]);
  });

  it("reads an attribute given with its type", () => {
    const clean = scrubBrowserSpan(
      streamed({
        "http.response.status_code": { type: "integer", value: 503 },
        "url.full": { type: "string", value: "https://x.example.test/a?b=c" },
      }),
      { generation: 2 },
    );

    expect(clean.attributes["http.response.status_code"]).toBe(503);
    expect(clean.attributes["url.path"]).toBe("/a");
  });

  it("keeps only values of the right shape", () => {
    const clean = scrubBrowserSpan(
      streamed({
        "http.request.method": `GET ${EMAIL}`,
        "http.response.status_code": "200 camille",
        "user.id": EMAIL,
        "sentry.source": "somewhere",
        "sentry.segment.id": TOKEN,
        "browser.web_vital.cls.value": "high",
      }),
      { generation: 0 },
    );

    expect(Object.keys(clean.attributes)).toEqual([GENERATION_ATTRIBUTE]);
  });

  it("cleans the name like the name of a step", () => {
    const clean = scrubBrowserSpan(
      streamed({}, `GET https://app.example.test/api/sync/pull?c=${TOKEN}`),
      { generation: 0 },
    );

    expect(clean.name).toBe("GET /api/sync/pull");
  });

  it("names the call of a route by its method and its path, not by its host", () => {
    const call = scrubBrowserSpan(
      streamed(
        {
          "sentry.op": "http.client",
          "http.request.method": "POST",
          "url.full": `http://localhost:3100/api/sync/pull?c=${TOKEN}`,
          "sentry.segment.name": "POST localhost",
        },
        "POST localhost",
      ),
      { generation: 0 },
    );

    expect(call.name).toBe("POST /api/sync/pull");
    expect(call.attributes["url.path"]).toBe("/api/sync/pull");
  });

  it("withholds the span of the sign-in page and of the calls to sign in", () => {
    const on = (attributes: Record<string, unknown>, onSignInScreen = false) =>
      scrubBrowserSpan(streamed(attributes), {
        generation: 3,
        onSignInScreen,
      }).attributes;

    expect(on({ "sentry.op": "pageload" }, true)).not.toHaveProperty(
      GENERATION_ATTRIBUTE,
    );
    // A span that ends after the redirect, started on the sign-in page.
    expect(
      on({ "url.full": "https://app.example.test/connexion" }),
    ).not.toHaveProperty(GENERATION_ATTRIBUTE);
    expect(
      on({ "url.full": "https://app.example.test/api/auth/verify" }),
    ).not.toHaveProperty(GENERATION_ATTRIBUTE);
    expect(on({ "url.full": "https://app.example.test/plats" })).toHaveProperty(
      GENERATION_ATTRIBUTE,
      3,
    );
  });

  it("withholds a span that started before the last sign-out, though it ends after the next sign-in", () => {
    const signedOutAt = 1_700_000_000.5 * 1000;
    const before = scrubBrowserSpan(streamed({}), {
      generation: 2,
      signedOutAt,
    });
    const after = scrubBrowserSpan(
      { ...streamed({}), start_timestamp: 1_700_000_001 },
      { generation: 2, signedOutAt },
    );

    expect(before.attributes).not.toHaveProperty(GENERATION_ATTRIBUTE);
    expect(after.attributes).toHaveProperty(GENERATION_ATTRIBUTE, 2);
  });

  it("is not fooled by the name of an attribute of Object.prototype, and never throws", () => {
    const hostile = streamed({
      constructor: "x",
      valueOf: "x",
      toString: "x",
      ["__proto__"]: "x",
      "sentry.op": "pageload",
    });
    const clean = scrubBrowserSpan(hostile, { generation: 0 });

    expect(Object.keys(clean.attributes)).not.toContain("constructor");
    expect(Object.keys(clean.attributes)).not.toContain("valueOf");
    // A span that cannot be read at all is sent bare, with no mark.
    const broken = scrubBrowserSpan(
      {
        ...streamed({}),
        get attributes(): never {
          throw new Error("boom");
        },
      },
      { generation: 0 },
    );
    expect(broken.attributes).toEqual({});
  });

  it("marks a span with no generation when nobody is signed in", () => {
    const clean = scrubBrowserSpan(streamed({ "sentry.op": "pageload" }), {
      generation: undefined,
    });

    expect(clean.attributes).toEqual({ "sentry.op": "pageload" });
  });

  it("keeps an error status and an unfinished span as they are", () => {
    const { end_timestamp: _end, ...open } = streamed({});
    void _end;

    const clean = scrubBrowserSpan(
      { ...open, status: "error" as const },
      { generation: 0 },
    );

    expect(clean.status).toBe("error");
    expect(clean).not.toHaveProperty("end_timestamp");
  });
});

describe("scrubBrowserLog", () => {
  const log = {
    level: "error" as const,
    message: `Could not save ${EMAIL} jeton=${TOKEN} https://app.example.test/x?code=123456#jeton=1 ${TOKEN}`,
    attributes: {
      "sentry.release": "abc123",
      "sentry.environment": "production",
      "sentry.sdk.name": "sentry.javascript.nextjs",
      "sentry.sdk.version": "11.29.0",
      "sentry.origin": "auto.log.console",
      "sentry.message.template": "Could not save %s",
      "sentry.message.parameter.0": EMAIL,
      "sentry.trace.parent_span_id": "b7ad6b7169203331",
      "user.id": "3fa9c1d2",
      "user.name": "Camille",
      "user.email": EMAIL,
      "user.ip_address": "203.0.113.7",
      dish: "Gratin",
    },
  };

  it("cleans the message like the message of an error", () => {
    const clean = scrubBrowserLog(log, {
      generation: 0,
      onSignInScreen: false,
    })!;

    const text = JSON.stringify(clean);
    for (const forbidden of [EMAIL, TOKEN, "123456", "app.example.test"]) {
      expect(text).not.toContain(forbidden);
    }
    expect(clean.message).toContain("Could not save");
  });

  it("drops the template and the parameters, the address, and every attribute the list does not know", () => {
    const clean = scrubBrowserLog(log, {
      generation: 3,
      onSignInScreen: false,
    })!;

    expect(clean.attributes).toEqual({
      "sentry.release": "abc123",
      "sentry.environment": "production",
      "sentry.sdk.name": "sentry.javascript.nextjs",
      "sentry.sdk.version": "11.29.0",
      "sentry.origin": "auto.log.console",
      "sentry.trace.parent_span_id": "b7ad6b7169203331",
      "user.id": "3fa9c1d2",
      "user.name": "Camille",
      [GENERATION_ATTRIBUTE]: 3,
    });
  });

  it("sends nothing while nobody is signed in", () => {
    expect(
      scrubBrowserLog(log, { generation: undefined, onSignInScreen: false }),
    ).toBeNull();
  });

  it("sends nothing from the sign-in page, where a code is typed", () => {
    expect(
      scrubBrowserLog(log, { generation: 0, onSignInScreen: true }),
    ).toBeNull();
  });

  it("reads no more than a bounded part of a very long message", () => {
    const started = Date.now();
    const clean = scrubBrowserLog(
      { level: "error", message: "/".repeat(80_000), attributes: {} },
      { generation: 0, onSignInScreen: false },
    );

    expect(Date.now() - started).toBeLessThan(1000);
    expect(clean?.message.length).toBeLessThanOrEqual(MAX_LOG_MESSAGE);
  });

  it("cuts a long message", () => {
    const clean = scrubBrowserLog(
      { level: "info", message: "word ".repeat(1000) },
      { generation: 0, onSignInScreen: false },
    )!;

    expect(clean.message).toHaveLength(MAX_LOG_MESSAGE);
  });
});

describe("scrubServerLog", () => {
  it("keeps the fields of the line of a route and nothing else", () => {
    const clean = scrubServerLog({
      level: "info",
      message: "API call",
      attributes: {
        route: "sync/push",
        status: 200,
        ms: 41,
        member: "Camille",
        device: "3fa9c1d2",
        schema: 3,
        received: 4,
        applied: 4,
        conflicts: 0,
        rejected: 0,
        rows: 2,
        from: 10,
        to: 12,
        more: false,
        result: "accepted",
        "sentry.release": "abc123",
        "user.id": "3fa9c1d2",
        "user.name": "Camille",
      },
    });

    expect(clean).toEqual({
      level: "info",
      message: "API call",
      attributes: {
        route: "sync/push",
        status: 200,
        ms: 41,
        member: "Camille",
        device: "3fa9c1d2",
        schema: 3,
        received: 4,
        applied: 4,
        conflicts: 0,
        rejected: 0,
        rows: 2,
        from: 10,
        to: 12,
        more: false,
        result: "accepted",
        "sentry.release": "abc123",
        "user.id": "3fa9c1d2",
        "user.name": "Camille",
      },
    });
  });

  it("drops the stack, the template, the parameters and any other attribute", () => {
    const clean = scrubServerLog({
      level: "error",
      message: "The route failed",
      attributes: {
        route: "auth/verify",
        error: "DatabaseError",
        code: "23505",
        at: ["src/server/auth/routes.ts:12:3"],
        email: EMAIL,
        "sentry.message.template": "x %s",
        "sentry.message.parameter.0": EMAIL,
        "server.address": "machine-17",
        "user.email": EMAIL,
        "user.ip_address": "203.0.113.7",
        "http.request.header.cookie": "a=b",
        token: TOKEN,
      },
    });

    expect(clean.attributes).toEqual({
      route: "auth/verify",
      error: "DatabaseError",
      code: "23505",
    });
  });

  it("keeps only values of the right shape", () => {
    const clean = scrubServerLog({
      level: "info",
      message: "API call",
      attributes: {
        route: `sync/push ${EMAIL}`,
        status: "200",
        device: EMAIL,
        error: "not an identifier at all",
        code: `23505 ${TOKEN}`,
        result: `accepted ${EMAIL}`,
        more: "yes",
      },
    });

    expect(clean.attributes).toEqual({});
  });

  it("cleans the message, which is a sentence of the code", () => {
    const clean = scrubServerLog({
      level: "warn",
      message: `Refused ${EMAIL} ${TOKEN}`,
    });

    expect(clean.message).not.toContain(EMAIL);
    expect(clean.message).not.toContain(TOKEN);
  });
});

describe("dropOutdatedTelemetry", () => {
  function spanItem(
    generation: number | undefined,
    extra: Record<string, unknown> = {},
  ) {
    return {
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      span_id: "b7ad6b7169203331",
      name: "/courses",
      attributes: {
        ...(generation === undefined
          ? {}
          : { [GENERATION_ATTRIBUTE]: { type: "integer", value: generation } }),
        "user.id": { type: "string", value: "3fa9c1d2" },
        ...extra,
      },
    };
  }

  function envelope(items: object[], type = "span", header = {}) {
    return [
      { sent_at: "2026-12-24T10:00:00.000Z", ...header },
      [
        [
          { type, item_count: items.length, content_type: "x" },
          { version: 2, items },
        ],
      ],
    ] as [Record<string, unknown>, [unknown, unknown][]];
  }

  it("keeps what was made after the last sign-out, without the mark", () => {
    const result = dropOutdatedTelemetry(envelope([spanItem(2)]), 2)!;

    const [itemHeader, payload] = result[1][0]! as [
      { item_count: number },
      { items: { attributes: Record<string, unknown> }[] },
    ];
    expect(itemHeader.item_count).toBe(1);
    expect(payload.items).toHaveLength(1);
    expect(payload.items[0]!.attributes).not.toHaveProperty(
      GENERATION_ATTRIBUTE,
    );
    expect(payload.items[0]!.attributes).toHaveProperty("user.id");
  });

  it("drops what was made before a sign-out, in spans and in logs", () => {
    for (const type of ["span", "log"]) {
      const result = dropOutdatedTelemetry(
        envelope([spanItem(1), spanItem(2)], type),
        2,
      )!;

      const [itemHeader, payload] = result[1][0]! as [
        { item_count: number },
        { items: unknown[] },
      ];
      expect(itemHeader.item_count).toBe(1);
      expect(payload.items).toHaveLength(1);
    }
  });

  it("drops the whole envelope when nothing of it is current", () => {
    expect(dropOutdatedTelemetry(envelope([spanItem(1)]), 2)).toBeUndefined();
    expect(
      dropOutdatedTelemetry(envelope([spanItem(1)], "log"), 2),
    ).toBeUndefined();
  });

  it("drops what carries no mark: made while nobody was signed in", () => {
    expect(
      dropOutdatedTelemetry(envelope([spanItem(undefined)]), 0),
    ).toBeUndefined();
  });

  it("lets nothing through while nobody is signed in", () => {
    expect(dropOutdatedTelemetry(envelope([spanItem(0)]), undefined)).toBe(
      undefined,
    );
  });

  it("leaves the errors as they are, whoever is signed in", () => {
    const errors = [
      { event_id: "e1" },
      [[{ type: "event" }, { message: "x" }]],
    ] as [Record<string, unknown>, [unknown, unknown][]];

    expect(dropOutdatedTelemetry(errors, undefined)).toEqual(errors);
    expect(dropOutdatedTelemetry(errors, 4)).toEqual(errors);
  });

  it("lets through the errors and the reports of the SDK, and nothing of any other kind", () => {
    const mixed = [
      {},
      [
        [{ type: "event" }, { message: "x" }],
        [{ type: "client_report" }, { discarded_events: [] }],
        [{ type: "transaction" }, { transaction: "/plats" }],
        [{ type: "trace_metric" }, { items: [] }],
      ],
    ] as [Record<string, unknown>, [unknown, unknown][]];

    const out = dropOutdatedTelemetry(mixed, undefined);

    expect(
      out?.[1].map(([header]) => (header as { type: string }).type),
    ).toEqual(["event", "client_report"]);
  });

  it("cleans the name of the segment again, which the SDK may have written back", () => {
    const item = spanItem(2, {
      "sentry.segment.name": {
        type: "string",
        value: `GET https://app.example.test/api/sync/pull?c=${TOKEN}`,
      },
    });

    const out = dropOutdatedTelemetry(envelope([item]), 2);
    const kept = (
      out?.[1][0]?.[1] as {
        items: { attributes: Record<string, { value: string }> }[];
      }
    ).items[0]!;

    expect(kept.attributes["sentry.segment.name"]?.value).toBe(
      "GET /api/sync/pull",
    );
  });

  it("cuts the header of the trace to a few fields and a path", () => {
    const result = dropOutdatedTelemetry(
      envelope([spanItem(0)], "span", {
        trace: {
          trace_id: "0af7651916cd43dd8448eb211c80319c",
          public_key: "public",
          release: "abc123",
          environment: "production",
          sample_rate: "1",
          sampled: "true",
          transaction: `GET https://app.example.test/courses?x=${TOKEN}`,
          user_id: "camille",
          user_segment: EMAIL,
          org_id: "1",
        },
      }),
      0,
    )!;

    expect(result[0].trace).toEqual({
      trace_id: "0af7651916cd43dd8448eb211c80319c",
      public_key: "public",
      release: "abc123",
      environment: "production",
      sample_rate: "1",
      sampled: "true",
      transaction: "GET /courses",
    });
  });
});

describe("holdsAnError", () => {
  it("is true for an error and false for the spans and the logs", () => {
    expect(holdsAnError([{}, [[{ type: "event" }, {}]]])).toBe(true);
    expect(holdsAnError([{}, [[{ type: "span" }, {}]]])).toBe(false);
    expect(holdsAnError([{}, [[{ type: "log" }, {}]]])).toBe(false);
    expect(holdsAnError([{}, [[{ type: "client_report" }, {}]]])).toBe(false);
  });
});

describe("consoleLogMessage", () => {
  it("keeps the sentence the code wrote, cleaned like the message of an error", () => {
    expect(consoleLogMessage(["Sync failed"])).toBe("Sync failed");
    const message = consoleLogMessage([`Saved ${EMAIL} jeton=${TOKEN}`]);

    expect(message).not.toContain(EMAIL);
    expect(message).not.toContain(TOKEN);
  });

  it("tells every other argument by its kind, never by its content", () => {
    class QuotaExceededError extends Error {
      constructor(message: string) {
        super(message);
        this.name = "QuotaExceededError";
      }
    }
    const message = consoleLogMessage([
      "Could not save",
      { name: "Tarte aux pommes" },
      ["Lait", "Pain"],
      "Tarte aux pommes",
      new QuotaExceededError("Lait"),
      { message: "x", name: "not a name!" },
      42,
      true,
      undefined,
      null,
    ]);

    expect(message).toBe(
      "Could not save [object] [array] [text] QuotaExceededError Error 42 true undefined null",
    );
    for (const household of ["Tarte", "Lait", "Pain"]) {
      expect(message).not.toContain(household);
    }
  });

  it("says an error that is alone by the name of its class", () => {
    const failure = new TypeError('"Tarte aux pommes" is not valid JSON');

    expect(consoleLogMessage([failure])).toBe("TypeError");
  });

  it("does not read the JSON of an object, whose quotes defeat a pattern", () => {
    const message = consoleLogMessage([
      "state",
      { token: "abc123shorttoken", code: "123456" },
    ]);

    expect(message).toBe("state [object]");
  });

  it("is bounded, in what it reads and in what it gives", () => {
    const long = consoleLogMessage(["/".repeat(80_000), ...Array(30).fill(1)]);

    expect(long.length).toBeLessThanOrEqual(MAX_LOG_MESSAGE);
    expect(consoleLogMessage([])).toBe("");
  });
});

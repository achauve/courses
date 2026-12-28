import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The browser build of the SDK cannot be loaded by Node (it is built for a
// bundler): the SDK is replaced by a recorder, and what is checked is what
// this application asks of it, and what its hooks do.
const sent = vi.hoisted(() => ({
  options: undefined as undefined | Record<string, unknown>,
  send: vi.fn(async (...args: unknown[]) => ({ args }) as object),
}));
const sentry = vi.hoisted(() => ({
  init: vi.fn(),
  breadcrumbsIntegration: vi.fn((options: object) => ({
    name: "Breadcrumbs",
    options,
  })),
  browserTracingIntegration: vi.fn((options: object) => ({
    name: "BrowserTracing",
    options,
  })),
  makeFetchTransport: vi.fn(),
  makeBrowserOfflineTransport: vi.fn(() =>
    vi.fn((options: Record<string, unknown>) => {
      sent.options = options;
      return { send: sent.send, flush: vi.fn() };
    }),
  ),
  addEventProcessor: vi.fn(),
  setUser: vi.fn(),
  getCurrentScope: vi.fn(() => ({ clearBreadcrumbs: vi.fn() })),
  getIsolationScope: vi.fn(() => ({ clearBreadcrumbs: vi.fn() })),
  startNewTrace: vi.fn(<T>(work: () => T) => work()),
  captureRouterTransitionStart: vi.fn(),
  captureMessage: vi.fn(),
  getClient: vi.fn((): object | undefined => undefined),
}));
vi.mock("@sentry/nextjs", () => sentry);

const DSN = "https://public@o0.ingest.example.test/1";

type InitOptions = {
  dsn: string;
  environment: string;
  dataCollection: Record<string, unknown>;
  tracesSampleRate?: number;
  transport: unknown;
  integrations: (defaults: { name: string }[]) => { name: string }[];
  beforeSend: (event: object) => Record<string, unknown>;
  beforeBreadcrumb: (breadcrumb: object) => object | null;
  tracePropagationTargets: RegExp[];
  propagateTraceparent: boolean;
  beforeSendSpan: (span: object) => {
    attributes: Record<string, unknown>;
  };
  beforeSendLog: (log: object) => {
    message: string;
    attributes: Record<string, unknown>;
  } | null;
};

/** An envelope of one item of this kind, made after this sign-out (or none). */
function envelope(type: string, generation: number | undefined) {
  const attributes =
    generation === undefined
      ? {}
      : { "app.gen": { type: "integer", value: generation } };
  return [{}, [[{ type, item_count: 1 }, { items: [{ attributes }] }]]];
}

/** The attributes as the SDK serializes them: each with its type. */
function toSerialized(attributes: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(attributes).map(([key, value]) => [
      key,
      {
        type: typeof value === "number" ? "integer" : "string",
        value,
      },
    ]),
  );
}

async function start(): Promise<InitOptions> {
  const { startBrowserMonitoring } = await import("./browser");
  startBrowserMonitoring();
  return sentry.init.mock.calls[0]![0] as InitOptions;
}

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", DSN);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const mock of Object.values(sentry)) mock.mockClear();
  sent.send.mockClear();
  vi.useRealTimers();
  window.history.replaceState(null, "", "/");
});

describe("a request given up on for lack of an answer (ticket #322)", () => {
  type Hook = (span: object, hint: { input: unknown }) => void;

  /** What the SDK calls when a request leaves, with its span. */
  async function hook(): Promise<Hook> {
    const on = vi.fn<(name: string, listener: Hook) => void>();
    sentry.getClient.mockReturnValue({ on });
    await start();
    const [name, listener] = on.mock.calls[0]!;
    expect(name).toBe("beforeOutgoingRequestSpan");
    return listener;
  }

  it("is said on its span, as soon as it is", async () => {
    const leaves = await hook();
    const span = { setAttribute: vi.fn() };
    const controller = new AbortController();
    leaves(span, {
      input: ["/api/sync/push", { signal: controller.signal }],
    });
    expect(span.setAttribute).not.toHaveBeenCalled();

    controller.abort(new DOMException("No answer in time", "TimeoutError"));

    expect(span.setAttribute.mock.calls).toEqual([["app.timed_out", true]]);
  });

  it("is not confused with one stopped for another reason, or that has no signal", async () => {
    const leaves = await hook();
    const span = { setAttribute: vi.fn() };
    const controller = new AbortController();
    leaves(span, { input: ["/plats", { signal: controller.signal }] });
    leaves(span, { input: ["/plats"] });
    leaves(span, { input: undefined });

    controller.abort();

    expect(span.setAttribute).not.toHaveBeenCalled();
  });
});

describe("startBrowserMonitoring", () => {
  it("starts nothing without a project address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { startBrowserMonitoring } = await import("./browser");

    startBrowserMonitoring();

    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("asks for errors, every trace and the logs: no session, no replay", async () => {
    const options = await start();

    expect(options.dsn).toBe(DSN);
    expect(options.environment).toBe("production");
    expect(options.tracesSampleRate).toBe(1);
    expect(options).not.toHaveProperty("replaysOnErrorSampleRate");
    expect(options).not.toHaveProperty("replaysSessionSampleRate");
  });

  it("sends the headers of the trace to our own routes and to nothing else", async () => {
    const options = await start();
    const goes = (address: string) =>
      options.tracePropagationTargets.some((target) => target.test(address));

    expect(options.propagateTraceparent).toBe(true);
    expect(goes("/api/sync/push")).toBe(true);
    expect(goes("/api/auth/request")).toBe(true);
    // Not a page, not a file of the application, and no other origin: a
    // pattern on the path alone would also match the address of another host
    // (`https://other.example.test/api/x`), which the SDK checks the origin of.
    expect(goes("/connexion")).toBe(false);
    expect(goes("/_next/static/chunks/a.js")).toBe(false);
    expect(goes("https://other.example.test/api/sync/push")).toBe(false);
    expect(goes("https://o0.ingest.example.test/api/1/envelope/")).toBe(false);
  });

  it("collects no personal data of its own", async () => {
    const options = await start();

    expect(options.dataCollection).toEqual({
      userInfo: false,
      cookies: false,
      httpHeaders: false,
      httpBodies: [],
      urlQueryParams: false,
      databaseQueryData: false,
    });
  });

  it("keeps the page loads, the navigations and the console as logs, and drops the rest of the defaults", async () => {
    const options = await start();
    const defaults = [
      "EventFilters",
      "FunctionToString",
      "ConversationId",
      "BrowserApiErrors",
      "Breadcrumbs",
      "Console",
      "GlobalHandlers",
      "LinkedErrors",
      "Dedupe",
      "HttpContext",
      "CultureContext",
      "BrowserSession",
      "BrowserTracing",
      "NextjsClientStackFrameNormalization",
    ].map((name) => ({ name }));

    const names = options.integrations(defaults).map(({ name }) => name);

    expect(names).toEqual([
      "EventFilters",
      "FunctionToString",
      "BrowserApiErrors",
      "GlobalHandlers",
      "LinkedErrors",
      "Dedupe",
      "NextjsClientStackFrameNormalization",
      "Breadcrumbs",
      "BrowserTracing",
      "ConsoleLogs",
    ]);
    // The page loads, the navigations, the calls, their timings, the long
    // tasks and frames and the interactions; not the resources.
    expect(sentry.browserTracingIntegration).toHaveBeenCalledWith(
      expect.objectContaining({
        ignoreResourceSpans: [
          "resource.script",
          "resource.css",
          "resource.img",
          "resource.link",
          "resource.other",
        ],
        enableLongTask: true,
        enableLongAnimationFrame: true,
        enableInp: true,
        enableHTTPTimings: true,
        linkPreviousTrace: "off",
      }),
    );
    // The console has no option here: it is the `Console` integration, left
    // out above (a test of the names). A click is described by its classes.
    expect(sentry.breadcrumbsIntegration).toHaveBeenCalledWith(
      expect.objectContaining({
        fetch: true,
        history: true,
        xhr: true,
        sentry: false,
      }),
    );
    const { dom } = sentry.breadcrumbsIntegration.mock.calls[0]![0] as {
      dom: { maskAttribute: (key: string, value: string) => string };
    };
    expect(dom.maskAttribute("class", "px-3")).toBe("px-3");
    expect(dom.maskAttribute("data-line", "Lait")).toBe("");
  });

  describe("the transport", () => {
    async function transport() {
      const options = await start();
      const make = options.transport as (o: object) => {
        send: (envelope: never) => Promise<unknown>;
      };
      return make({});
    }

    it("keeps only errors for the queue: a span or a log made offline is lost", async () => {
      const { send } = await transport();
      const shouldStore = sent.options!.shouldStore as (
        envelope: object,
        error: Error,
        retryDelay: number,
      ) => boolean;
      const error = new Error("offline");
      const identity = await import("./identity");
      identity.identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });

      await send(envelope("event", undefined) as never);
      await send(envelope("span", 0) as never);
      await send(envelope("log", 0) as never);

      const [event, span, log] = sent.send.mock.calls.map(
        (call) => call[0] as object,
      );
      expect(shouldStore(event!, error, 5000)).toBe(true);
      expect(shouldStore(span!, error, 5000)).toBe(false);
      expect(shouldStore(log!, error, 5000)).toBe(false);
    });

    it("puts nothing back in the queue after a sign-out, whatever was being sent", async () => {
      const { send } = await transport();
      const shouldStore = sent.options!.shouldStore as (
        envelope: object,
        error: Error,
        retryDelay: number,
      ) => boolean;
      const error = new Error("offline");
      const event = [{ event_id: "e1" }, [[{ type: "event" }, {}]]] as never;
      await send(event);
      const inFlight = sent.send.mock.calls[0]![0] as object;
      const fromTheQueue = JSON.parse(JSON.stringify(inFlight)) as object;
      expect(shouldStore(inFlight, error, 5000)).toBe(true);

      const identity = await import("./identity");
      identity.forgetIdentity();

      expect(shouldStore(inFlight, error, 5000)).toBe(false);
      // An envelope read back from the queue is a copy: it is of before too.
      expect(shouldStore(fromTheQueue, error, 5000)).toBe(false);
    });
  });

  describe("the spans and the logs on their way to the network", () => {
    async function signedInTransport() {
      const options = await start();
      const make = options.transport as (o: object) => {
        send: (envelope: never) => Promise<unknown>;
      };
      const { send } = make({});
      const identity = await import("./identity");
      identity.identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
      return { options, send, identity };
    }

    it("lets through what was made since the last sign-out, with the person, and takes the mark off", async () => {
      const { options, send } = await signedInTransport();
      const span = options.beforeSendSpan({
        trace_id: "0af7651916cd43dd8448eb211c80319c",
        span_id: "b7ad6b7169203331",
        name: "/courses",
        start_timestamp: 1,
        status: "ok",
        is_segment: true,
        attributes: { "user.id": "3fa9c1d2", "user.name": "Camille" },
      });

      await send([
        {},
        [
          [
            { type: "span", item_count: 1 },
            { items: [{ attributes: toSerialized(span.attributes) }] },
          ],
        ],
      ] as never);

      const items = (
        sent.send.mock.calls[0]![0] as [
          unknown,
          [unknown, { items: { attributes: Record<string, unknown> }[] }][],
        ]
      )[1][0]![1].items;
      expect(items).toHaveLength(1);
      expect(Object.keys(items[0]!.attributes)).toEqual([
        "user.id",
        "user.name",
      ]);
    });

    it("takes out of the buffer what was made before a sign-out, whenever the SDK flushes it", async () => {
      const { options, send, identity } = await signedInTransport();
      const span = options.beforeSendSpan({
        trace_id: "0af7651916cd43dd8448eb211c80319c",
        span_id: "b7ad6b7169203331",
        name: "/courses",
        start_timestamp: 1,
        status: "ok",
        is_segment: true,
        attributes: { "user.id": "3fa9c1d2", "user.name": "Camille" },
      });
      const log = options.beforeSendLog({ level: "info", message: "hello" })!;

      await identity.forgetMonitoring();
      await send([
        {},
        [
          [
            { type: "span", item_count: 1 },
            { items: [{ attributes: toSerialized(span.attributes) }] },
          ],
        ],
      ] as never);
      await send([
        {},
        [
          [
            { type: "log", item_count: 1 },
            { items: [{ attributes: toSerialized(log.attributes) }] },
          ],
        ],
      ] as never);
      identity.identifyMonitoring({ member: "Alex", device: "11112222" });
      await send([
        {},
        [
          [
            { type: "span", item_count: 1 },
            { items: [{ attributes: toSerialized(span.attributes) }] },
          ],
        ],
      ] as never);

      // Neither the span nor the log of before the sign-out left; and the
      // person who signed in after could not make them theirs.
      expect(sent.send).not.toHaveBeenCalled();
    });

    it("lets nothing through while nobody is signed in, and still lets an error go", async () => {
      const options = await start();
      const make = options.transport as (o: object) => {
        send: (envelope: never) => Promise<unknown>;
      };
      const { send } = make({});
      const span = options.beforeSendSpan({
        trace_id: "0af7651916cd43dd8448eb211c80319c",
        span_id: "b7ad6b7169203331",
        name: "/connexion",
        start_timestamp: 1,
        status: "ok",
        is_segment: true,
        attributes: {},
      });

      expect(options.beforeSendLog({ level: "info", message: "x" })).toBeNull();
      await send([
        {},
        [
          [
            { type: "span", item_count: 1 },
            { items: [{ attributes: toSerialized(span.attributes) }] },
          ],
        ],
      ] as never);
      expect(sent.send).not.toHaveBeenCalled();

      await send([{}, [[{ type: "event" }, {}]]] as never);
      expect(sent.send).toHaveBeenCalledOnce();
    });

    it("cleans the log of the console like the message of an error, and sends none from the sign-in page", async () => {
      const { options } = await signedInTransport();

      const clean = options.beforeSendLog({
        level: "error",
        message: "Could not save camille@example.test jeton=abc",
        attributes: { "sentry.message.parameter.0": "camille@example.test" },
      })!;

      expect(JSON.stringify(clean)).not.toContain("camille@example.test");
      expect(clean.attributes).not.toHaveProperty("sentry.message.parameter.0");

      window.history.replaceState(null, "", "/connexion#jeton=abc");
      expect(
        options.beforeSendLog({ level: "info", message: "code 123456" }),
      ).toBeNull();
    });
  });

  it("cleans every event and every step of the trail before it leaves", async () => {
    window.history.replaceState(null, "", "/plats?q=x#jeton=abc");
    const options = await start();

    const event = options.beforeSend({
      request: { url: window.location.href, headers: { Cookie: "a=b" } },
      exception: { values: [{ type: "Error", value: "Cannot read x" }] },
    });
    const step = options.beforeBreadcrumb({
      category: "console",
      message: "hello",
    });

    expect(event.request).toEqual({ url: "/plats" });
    expect(JSON.stringify(event)).not.toContain("jeton");
    expect(step).toBeNull();
  });

  it("puts only the path in the event, before any cleaning", async () => {
    window.history.replaceState(null, "", "/courses?q=x&token=abc#jeton=def");
    const { withPage } = await import("./browser");

    const event = withPage({ exception: { values: [] } } as {
      request?: { url?: string };
    });

    expect(event.request).toEqual({ url: "/courses" });
    const text = JSON.stringify(event);
    for (const forbidden of ["q=x", "token", "abc", "jeton", "def", "#", "?"]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("names the page of an error that came without an address, by its path", async () => {
    window.history.replaceState(null, "", "/courses?q=x#jeton=abc");
    const options = await start();

    const event = options.beforeSend({
      exception: { values: [{ type: "Error", value: "x" }] },
    });

    expect(event.request).toEqual({ url: "/courses" });
    expect(JSON.stringify(event)).not.toContain("jeton");
  });

  it("sends an error of the sign-in page without its message", async () => {
    window.history.replaceState(null, "", "/connexion#jeton=abc");
    const options = await start();

    const event = options.beforeSend({
      exception: { values: [{ type: "Error", value: "code 123456" }] },
    }) as { exception: { values: { type: string; value?: string }[] } };

    expect(event.exception.values[0]!.type).toBe("Error");
    expect(event.exception.values[0]!.value).toBeUndefined();
  });

  it("names the person once identified, and forgets them on request", async () => {
    await start();
    const identity = await import("./identity");

    identity.identifyMonitoring({ member: "Camille", device: "3fa9c1d2" });
    expect(sentry.setUser).toHaveBeenCalledWith({
      id: "3fa9c1d2",
      username: "Camille",
    });

    await identity.forgetMonitoring();
    expect(sentry.setUser).toHaveBeenLastCalledWith(null);
  });

  it("gives every call of the synchronisation a trace of its own", async () => {
    await start();
    const { inNewTrace } = await import("./identity");

    const result = await inNewTrace(async () => "synced");

    expect(result).toBe("synced");
    expect(sentry.startNewTrace).toHaveBeenCalledOnce();
  });

  it("sends an incident with its sentence and its number, whole once cleaned", async () => {
    const options = await start();
    const { reportIncident } = await import("./identity");

    const message = "Sync: unreadable row, regularItems.positionChosenAt";
    reportIncident(message, { row_version: 1234 });

    expect(sentry.captureMessage).toHaveBeenCalledWith(message, {
      level: "error",
      tags: { row_version: 1234 },
    });
    expect(
      options.beforeSend({ message, tags: { row_version: 1234 } }),
    ).toMatchObject({ message, tags: { row_version: 1234 } });
  });

  it("tells Sentry about a navigation of the App Router, and never fails because of it", async () => {
    const { captureNavigation } = await import("./browser");

    captureNavigation("/plats", "push");
    expect(sentry.captureRouterTransitionStart).toHaveBeenCalledWith(
      "/plats",
      "push",
    );

    sentry.captureRouterTransitionStart.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    expect(() => captureNavigation("/courses", "traverse")).not.toThrow();
  });

  it("never throws when Sentry cannot start", async () => {
    sentry.init.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { startBrowserMonitoring } = await import("./browser");

    expect(() => startBrowserMonitoring()).not.toThrow();
  });
});

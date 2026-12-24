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
};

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

describe("startBrowserMonitoring", () => {
  it("starts nothing without a project address", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    const { startBrowserMonitoring } = await import("./browser");

    startBrowserMonitoring();

    expect(sentry.init).not.toHaveBeenCalled();
  });

  it("asks for errors only: no tracing, no session, no replay", async () => {
    const options = await start();

    expect(options.dsn).toBe(DSN);
    expect(options.environment).toBe("production");
    expect(options.tracesSampleRate).toBeUndefined();
    expect(options).not.toHaveProperty("replaysOnErrorSampleRate");
    expect(options).not.toHaveProperty("replaysSessionSampleRate");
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

  it("drops the console, the sessions and the tracing from the default integrations", async () => {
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
    ]);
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

  it("never throws when Sentry cannot start", async () => {
    sentry.init.mockImplementationOnce(() => {
      throw new Error("boom");
    });
    const { startBrowserMonitoring } = await import("./browser");

    expect(() => startBrowserMonitoring()).not.toThrow();
  });
});

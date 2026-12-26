import { afterEach, describe, expect, it, vi } from "vitest";
import { config } from "zod";

const started = vi.fn();
const loaded = vi.fn();
const navigated = vi.fn();

vi.mock("@/lib/monitoring/browser", () => {
  loaded();
  return { startBrowserMonitoring: started, captureNavigation: navigated };
});

afterEach(() => {
  started.mockReset();
  loaded.mockReset();
  navigated.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("instrumentation-client", () => {
  it("stops zod from compiling its parsers, which a content security policy would report", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    await import("./instrumentation-client");

    expect(config().jitless).toBe(true);
  });

  it("loads nothing and sends nothing without a project address", async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal("fetch", fetchSpy);
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    await import("./instrumentation-client");
    await Promise.resolve();

    expect(loaded).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("loads Sentry's chunk and starts it with a project address", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );

    await import("./instrumentation-client");
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());

    expect(loaded).toHaveBeenCalledOnce();
  });

  it("hands the navigations of the App Router to Sentry once it is loaded, and not before", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );

    const client = await import("./instrumentation-client");
    // The chunk is not there yet: nothing to tell, nothing thrown.
    expect(() =>
      client.onRouterTransitionStart("/plats", "push"),
    ).not.toThrow();
    expect(navigated).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());

    client.onRouterTransitionStart("/historique", "traverse");

    expect(navigated).toHaveBeenCalledExactlyOnceWith(
      "/historique",
      "traverse",
    );
  });

  it("does nothing about a navigation without a project address, and loads nothing", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");

    const client = await import("./instrumentation-client");
    client.onRouterTransitionStart("/plats", "push");
    await Promise.resolve();

    expect(loaded).not.toHaveBeenCalled();
    expect(navigated).not.toHaveBeenCalled();
  });

  it("never lets a navigation fail because Sentry does", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
    navigated.mockImplementation(() => {
      throw new Error("boom");
    });

    const client = await import("./instrumentation-client");
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());

    expect(() =>
      client.onRouterTransitionStart("/plats", "push"),
    ).not.toThrow();
  });

  it("lets the application start when Sentry cannot be loaded or started", async () => {
    vi.stubEnv(
      "NEXT_PUBLIC_SENTRY_DSN",
      "https://public@o0.ingest.example.test/1",
    );
    started.mockImplementation(() => {
      throw new Error("boom");
    });
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);

    await import("./instrumentation-client");
    await vi.waitFor(() => expect(started).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off("unhandledRejection", unhandled);

    expect(unhandled).not.toHaveBeenCalled();
  });
});

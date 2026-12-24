import { afterEach, describe, expect, it, vi } from "vitest";

const started = vi.fn();
const loaded = vi.fn();

vi.mock("@/lib/monitoring/browser", () => {
  loaded();
  return { startBrowserMonitoring: started };
});

afterEach(() => {
  started.mockReset();
  loaded.mockReset();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("instrumentation-client", () => {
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

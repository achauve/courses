import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(async () => {
  const { setFailureReporter } = await import("./failure-report");
  setFailureReporter();
  vi.resetModules();
});

const report = {
  msg: "Sync: the request failed",
  info: { error: "Error", at: [] },
  error: new Error("x"),
};

describe("the failure reporter", () => {
  // Next.js bundles `src/instrumentation.ts` and each route separately: each
  // has its own copy of this module, and Sentry registers itself in the
  // first one while the routes report through the others. Found on the
  // production build, where no server error was ever sent.
  it("registered in one copy of the module, is found by another copy", async () => {
    const received = vi.fn();
    const instrumentation = await import("./failure-report");
    vi.resetModules();
    const route = await import("./failure-report");
    expect(route).not.toBe(instrumentation);

    instrumentation.setFailureReporter(received);
    route.reportFailure(report);

    expect(received).toHaveBeenCalledWith(report);
  });

  it("is replaced by a second registration, and cut by one without argument", async () => {
    const first = vi.fn();
    const second = vi.fn();
    const instrumentation = await import("./failure-report");
    vi.resetModules();
    const route = await import("./failure-report");

    instrumentation.setFailureReporter(first);
    route.setFailureReporter(second);
    route.reportFailure(report);
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);

    instrumentation.setFailureReporter();
    route.reportFailure(report);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("reports nowhere by default, and never throws", async () => {
    const { reportFailure, setFailureReporter } =
      await import("./failure-report");
    expect(() => reportFailure(report)).not.toThrow();

    setFailureReporter(() => {
      throw new Error("boom");
    });
    expect(() => reportFailure(report)).not.toThrow();
  });
});

import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";

const logger = vi.hoisted(() => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@sentry/nextjs", () => ({ logger }));

import { consoleLogsIntegration } from "./console-logs";

// The console as the test found it: the integration wraps it for good (once).
const original = { ...console };

describe("consoleLogsIntegration", () => {
  const calls = {
    log: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };

  // Installed once, like in the page: the wrapper keeps the methods it found.
  beforeAll(() => {
    Object.assign(console, calls);
    consoleLogsIntegration().setupOnce();
  });

  afterAll(() => {
    Object.assign(console, original);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("is named like the integration of the SDK it replaces", () => {
    expect(consoleLogsIntegration().name).toBe("ConsoleLogs");
  });

  it("passes the call to the console, then reports the sentence and the kinds of the rest", () => {
    console.error("Could not save", { name: "Tarte aux pommes" }, [1]);

    expect(calls.error).toHaveBeenCalledWith(
      "Could not save",
      { name: "Tarte aux pommes" },
      [1],
    );
    expect(logger.error).toHaveBeenCalledWith(
      "Could not save [object] [array]",
    );
  });

  it("maps the four methods to three levels", () => {
    console.log("a");
    console.info("b");
    console.warn("c");

    expect(logger.info).toHaveBeenCalledWith("a");
    expect(logger.info).toHaveBeenCalledWith("b");
    expect(logger.warn).toHaveBeenCalledWith("c");
  });

  it("never gets in the way of the page, or reports itself", () => {
    logger.error.mockImplementationOnce(() => {
      throw new Error("sdk down");
    });
    expect(() => console.error("x")).not.toThrow();

    // A log written by the reporting itself is not reported again.
    logger.warn.mockImplementationOnce(() => {
      console.warn("inside");
    });
    console.warn("outer");
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });
});

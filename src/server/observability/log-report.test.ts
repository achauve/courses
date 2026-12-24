import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REPORTED_FIELDS,
  logReportOf,
  summaryOf,
  reportLog,
  setLogReporter,
} from "./log-report";

afterEach(() => {
  setLogReporter();
  vi.resetModules();
});

describe("logReportOf", () => {
  it("keeps the fields of the closed list, in a fixed order, and the message of a failure", () => {
    const report = logReportOf({
      level: "error",
      event: "api",
      route: "sync/push",
      status: 500,
      ms: 41,
      member: "Camille",
      device: "3fa9c1d2",
      received: 4,
      more: false,
      msg: "The route failed",
      error: "DatabaseError",
      code: "40001",
      table: "meal",
    });

    expect(report).toEqual({
      level: "error",
      message: "The route failed (sync/push)",
      attributes: {
        route: "sync/push",
        status: 500,
        "http.route": "/api/sync/push",
        "http.response.status_code": 500,
        ms: 41,
        member: "Camille",
        device: "3fa9c1d2",
        received: 4,
        more: false,
        error: "DatabaseError",
        code: "40001",
        table: "meal",
      },
    });
  });

  it("never carries the stack, the event name, or a field the list does not name", () => {
    const report = logReportOf({
      level: "info",
      event: "api",
      route: "auth/request",
      status: 200,
      at: ["src/server/auth/routes.ts:12:3"],
      email: "camille@example.test",
      token: "k3J9xQ2mZ7vL1pR8tY5wN4cB6dF0gH2a",
    });

    expect(report.message).toBe("auth/request 200");
    expect(Object.keys(report.attributes)).toEqual([
      "route",
      "status",
      "http.route",
      "http.response.status_code",
    ]);
  });

  it("tells a call by its route, its status and its duration, and nothing else", () => {
    expect(
      summaryOf({
        route: "sync/pull",
        status: 200,
        ms: 57.6,
        member: "Camille",
        device: "3fa9c1d2",
        rows: 4,
        result: "sent",
      }),
    ).toBe("sync/pull 200 58 ms");
    expect(summaryOf({ route: "auth/verify", status: 410 })).toBe(
      "auth/verify 410",
    );
  });

  it("follows the sentence of a failure with its route", () => {
    expect(
      summaryOf({
        route: "sync/pull",
        status: 503,
        ms: 12,
        msg: "Sync: the session cannot be checked",
      }),
    ).toBe("Sync: the session cannot be checked (sync/pull)");
    // A failure with no route is the sentence alone.
    expect(summaryOf({ msg: "The route failed" })).toBe("The route failed");
  });

  it("falls back to the plain sentence, and never reads a route that is not one", () => {
    expect(summaryOf({})).toBe("API call");
    for (const route of [
      "Camille@example.test",
      "sync/pull?c=1",
      "../etc/passwd",
      { nested: true },
    ]) {
      const text = summaryOf({ route, status: 200, ms: 1 });
      expect(text).toBe("200 1 ms");
      expect(logReportOf({ route, status: 200 }).attributes).not.toHaveProperty(
        "http.route",
      );
    }
  });

  it("gives the route and the status the names of the spans, next to its own", () => {
    const { attributes } = logReportOf({ route: "sync/push", status: 409 });

    expect(attributes).toMatchObject({
      route: "sync/push",
      "http.route": "/api/sync/push",
      status: 409,
      "http.response.status_code": 409,
    });
  });

  it("drops a value that is not a string, a finite number or a boolean", () => {
    const report = logReportOf({
      level: "warn",
      route: { nested: true },
      status: Number.NaN,
      ms: Number.POSITIVE_INFINITY,
      member: null,
      more: "yes",
      result: "refused",
    });

    expect(report.level).toBe("warn");
    expect(report.attributes).toEqual({ more: "yes", result: "refused" });
  });

  it("names a level it does not know as an information", () => {
    expect(logReportOf({ level: "silly" }).level).toBe("info");
  });

  it("lists the fields of the log of a route", () => {
    expect(REPORTED_FIELDS).not.toContain("at");
    expect(REPORTED_FIELDS).toContain("member");
    expect(REPORTED_FIELDS).toContain("device");
  });
});

describe("reportLog", () => {
  it("hands the report to the reporter that is registered", () => {
    const reporter = vi.fn();
    setLogReporter(reporter);

    reportLog({ level: "info", route: "sync/pull", status: 200 });

    expect(reporter).toHaveBeenCalledWith({
      level: "info",
      message: "sync/pull 200",
      attributes: {
        route: "sync/pull",
        status: 200,
        "http.route": "/api/sync/pull",
        "http.response.status_code": 200,
      },
    });
  });

  it("does nothing without a reporter, and never throws", () => {
    expect(() => reportLog({ level: "info" })).not.toThrow();
    setLogReporter(() => {
      throw new Error("boom");
    });

    expect(() => reportLog({ level: "info" })).not.toThrow();
  });

  it("finds the reporter from another copy of the module, as Next.js bundles do", async () => {
    const reporter = vi.fn();
    setLogReporter(reporter);
    vi.resetModules();
    const another = await import("./log-report");

    another.reportLog({ level: "info", route: "auth/logout", status: 200 });

    expect(reporter).toHaveBeenCalledOnce();
  });
});

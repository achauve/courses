import { afterEach, describe, expect, it, vi } from "vitest";

import {
  REPORTED_FIELDS,
  logReportOf,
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
      message: "The route failed",
      attributes: {
        route: "sync/push",
        status: 500,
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

    expect(report.message).toBe("API call");
    expect(Object.keys(report.attributes)).toEqual(["route", "status"]);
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
      message: "API call",
      attributes: { route: "sync/pull", status: 200 },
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

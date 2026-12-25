import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  logFailure,
  note,
  noteFailure,
  setLogSink,
  withApiLog,
  type LogSink,
} from "./api-log";

import { awaitsIdentity, identityOf, onCallChange } from "./call-registry";
import { setLogReporter, type LogReport } from "./log-report";

const lines: { level: string; line: Record<string, unknown> }[] = [];
const collect: LogSink = (level, line) => {
  lines.push({ level, line: JSON.parse(line) });
};

afterEach(() => {
  setLogReporter();
  setLogSink();
  lines.length = 0;
  vi.restoreAllMocks();
});

const request = () => new Request("http://localhost:3000/api/sync/pull");

describe("withApiLog", () => {
  it("writes one line, with the route, the status and the duration", async () => {
    setLogSink(collect);
    const routeCall = withApiLog("sync/pull", async () => {
      note({ member: "Camille", device: "3fa9c1d2", schema: 14, rows: 27 });
      return Response.json({}, { status: 200 });
    });

    const response = await routeCall(request());

    expect(response.status).toBe(200);
    expect(lines).toHaveLength(1);
    expect(lines[0]!.level).toBe("info");
    expect(lines[0]!.line).toEqual({
      level: "info",
      event: "api",
      route: "sync/pull",
      status: 200,
      ms: expect.any(Number),
      member: "Camille",
      device: "3fa9c1d2",
      schema: 14,
      rows: 27,
    });
    expect(Object.keys(lines[0]!.line).slice(0, 5)).toEqual([
      "level",
      "event",
      "route",
      "status",
      "ms",
    ]);
  });

  it("is a warning for a refusal, an error for a failure", async () => {
    setLogSink(collect);
    await withApiLog("sync/pull", async () =>
      Response.json({}, { status: 401 }),
    )(request());
    await withApiLog("sync/pull", async () =>
      Response.json({}, { status: 503 }),
    )(request());

    expect(lines.map((entry) => entry.level)).toEqual(["warn", "error"]);
  });

  it("gives the answer it was given, untouched, and the same one when the log fails", async () => {
    setLogSink(() => {
      throw new Error("the log is down");
    });
    const answer = Response.json({ ok: true }, { status: 200 });

    const response = await withApiLog(
      "auth/logout",
      async () => answer,
    )(request());

    expect(response).toBe(answer);
  });

  it("lets an error thrown by the route through, and logs a 500", async () => {
    setLogSink(collect);
    const failure = new Error("camille@example.test");

    await expect(
      withApiLog("sync/push", async () => {
        throw failure;
      })(request()),
    ).rejects.toBe(failure);

    expect(lines[0]!.line).toMatchObject({
      level: "error",
      route: "sync/push",
      status: 500,
      msg: "The route failed",
      error: "Error",
    });
    expect(JSON.stringify(lines)).not.toContain("camille");
  });

  it("names a failure by a fixed sentence and where it comes from, never its message", async () => {
    setLogSink(collect);
    const error = Object.assign(
      new Error("value of the household: Poulet rôti du dimanche"),
      { code: "23505", detail: "Key (name)=(Poulet rôti du dimanche)" },
    );

    await withApiLog("sync/push", async () => {
      noteFailure("Sync: the request failed", error);
      return Response.json({}, { status: 500 });
    })(request());

    expect(lines[0]!.line).toMatchObject({
      level: "error",
      status: 500,
      msg: "Sync: the request failed",
      error: "Error",
      code: "23505",
    });
    expect(JSON.stringify(lines)).not.toContain("Poulet");
  });

  it("writes a failure outside any call at once, without its message", () => {
    setLogSink(collect);

    noteFailure("Database: an idle connection failed", new Error("host=db.x"));

    expect(lines).toEqual([
      {
        level: "error",
        line: {
          level: "error",
          event: "error",
          msg: "Database: an idle connection failed",
          error: "Error",
          at: expect.any(Array),
        },
      },
    ]);
    expect(JSON.stringify(lines)).not.toContain("db.x");
  });

  it("writes a failure of the pool at once, even from the context of a call that is over", async () => {
    setLogSink(collect);
    let later = () => {};
    await withApiLog("sync/pull", async () => {
      later = () =>
        logFailure("Database: an idle connection failed", new Error("host=db"));
      return Response.json({}, { status: 200 });
    })(request());
    lines.length = 0;

    later();

    expect(lines).toEqual([
      {
        level: "error",
        line: expect.objectContaining({
          event: "error",
          msg: "Database: an idle connection failed",
        }),
      },
    ]);
  });

  it("keeps only the facts it knows, short and without control characters", async () => {
    setLogSink(collect);

    await withApiLog("auth/verify", async () => {
      note({ member: "Ca\nmille".padEnd(200, "x"), received: Number.NaN });
      note({ ...({ email: "camille@example.test" } as object) });
      return Response.json({}, { status: 200 });
    })(request());

    const line = lines[0]!.line;
    expect(line).not.toHaveProperty("email");
    expect(line).not.toHaveProperty("received");
    expect((line.member as string).length).toBe(80);
    expect(line.member).not.toContain("\n");
  });

  it("writes nothing in a test, unless a test asks for the lines", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await withApiLog("sync/pull", async () =>
      Response.json({}, { status: 503 }),
    )(request());

    expect(log).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
  });

  it("warns of a column left out, by its name only, and hands it to Sentry", async () => {
    const lines: Record<string, unknown>[] = [];
    const reports: LogReport[] = [];
    setLogSink((_level, line) => lines.push(JSON.parse(line)));
    setLogReporter((report) => reports.push(report));
    const call = (leftOut: string) =>
      withApiLog("sync/push", async () => {
        note({ leftOut });
        return Response.json({});
      })(request());

    await call("shoppingItems.checkedAt");
    await call("Poulet rôti du dimanche");

    expect(lines[0]).toMatchObject({
      level: "warn",
      status: 200,
      leftOut: "shoppingItems.checkedAt",
    });
    expect(reports[0]).toMatchObject({
      level: "warn",
      attributes: { leftOut: "shoppingItems.checkedAt" },
    });
    expect(lines[1]).not.toHaveProperty("leftOut");
    expect(JSON.stringify([lines[1], reports[1]])).not.toContain("Poulet");
  });

  it("is a no-op to note outside a call", () => {
    expect(() => note({ member: "Camille" })).not.toThrow();
  });
});

describe("the logs and the spans of a call, for Sentry", () => {
  it("hands the line to the log reporter, from the closed list, even when it is not written", async () => {
    const reports: LogReport[] = [];
    setLogReporter((report) => reports.push(report));

    await withApiLog("sync/push", async () => {
      note({ member: "Camille", device: "3fa9c1d2", received: 4 });
      noteFailure(
        "Sync: the request failed",
        Object.assign(new Error("x"), {
          code: "40001",
        }),
      );
      return Response.json({}, { status: 503 });
    })(request());

    expect(reports).toHaveLength(1);
    expect(reports[0]).toEqual({
      level: "error",
      message: "Sync: the request failed (sync/push)",
      attributes: {
        route: "sync/push",
        status: 503,
        "http.route": "/api/sync/push",
        "http.response.status_code": 503,
        ms: expect.any(Number),
        member: "Camille",
        device: "3fa9c1d2",
        received: 4,
        error: "Error",
        code: "40001",
      },
    });
  });

  it("registers the person of a call for its spans, and the call over, awaits nobody", async () => {
    const exporter = new InMemorySpanExporter();
    trace.disable();
    trace.setGlobalTracerProvider(
      new BasicTracerProvider({
        spanProcessors: [new SimpleSpanProcessor(exporter)],
      }),
    );
    const heard: string[] = [];
    const stop = onCallChange((traceId) => heard.push(traceId));
    try {
      await withApiLog("sync/pull", async () => {
        note({ member: "Camille", device: "3fa9c1d2" });
        return Response.json({});
      })(request());
    } finally {
      stop();
      trace.disable();
    }

    const [span] = exporter.getFinishedSpans();
    const traceId = span!.spanContext().traceId;
    // Told when the guard named the person, and again when the call was over.
    expect(heard).toEqual([traceId, traceId]);
    expect(identityOf(traceId)).toEqual({
      member: "Camille",
      device: "3fa9c1d2",
    });
    expect(awaitsIdentity(traceId)).toBe(false);
    expect(span?.attributes).toMatchObject({
      "app.member": "Camille",
      "app.device": "3fa9c1d2",
    });
  });

  it("a call with no real trace registers nothing and still answers", async () => {
    trace.disable();

    const response = await withApiLog("sync/pull", async () => {
      note({ member: "Camille" });
      return Response.json({});
    })(request());

    expect(response.status).toBe(200);
  });
});

// @vitest-environment node
import { AsyncLocalStorage } from "node:async_hooks";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import {
  ROOT_CONTEXT,
  context,
  trace,
  type Context,
  type ContextManager,
} from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import * as Sentry from "@sentry/nextjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { logFailure, note, noteFailure, withApiLog } from "./api-log";
import { setFailureReporter } from "./failure-report";
import { setLogReporter } from "./log-report";

// `after` of Next.js runs a task once the answer has left; here the tasks wait
// in a list until a test runs them, or `after` refuses as outside a request.
const deferred = vi.hoisted(() => ({
  tasks: [] as (() => Promise<void>)[],
  refuse: false,
}));
vi.mock("next/server", () => ({
  after: (task: () => Promise<void>) => {
    if (deferred.refuse)
      throw new Error("`after` was called outside a request");
    deferred.tasks.push(task);
  },
}));

// Fake values only: example.test is reserved and never resolves.
const EMAIL = "camille@example.test";
const DETAIL = `Key (email)=(${EMAIL}) already exists.`;

/**
 * The context manager `@vercel/otel` registers in the real server: the active
 * span follows the calls, as it does there.
 */
class StorageContextManager implements ContextManager {
  private readonly storage = new AsyncLocalStorage<Context>();
  active(): Context {
    return this.storage.getStore() ?? ROOT_CONTEXT;
  }
  with<A extends unknown[], F extends (...args: A) => ReturnType<F>>(
    active: Context,
    fn: F,
    thisArg?: ThisParameterType<F>,
    ...args: A
  ): ReturnType<F> {
    return this.storage.run(active, () => fn.call(thisArg, ...args));
  }
  bind<T>(_context: Context, target: T): T {
    return target;
  }
  enable(): this {
    return this;
  }
  disable(): this {
    return this;
  }
}

/** What reaches "Sentry": a local listener, no outside call. */
const received: string[] = [];
let listener: Server;
let provider: BasicTracerProvider;
let providerRegistered: boolean;
const finished = new InMemorySpanExporter();

beforeAll(async () => {
  listener = createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      received.push(Buffer.concat(chunks).toString("utf8"));
      response.writeHead(200, { "content-type": "application/json" });
      response.end("{}");
    });
  });
  await new Promise<void>((resolve) =>
    listener.listen(0, "127.0.0.1", resolve),
  );
  const { port } = listener.address() as AddressInfo;

  vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", `http://public@127.0.0.1:${port}/1`);
  await import("./sentry-server");

  // What `registerOTel` does, after Sentry: the global provider of
  // OpenTelemetry must still be free to take. A Sentry that had registered a
  // provider of its own (`enableOpenTelemetrySetup`) would have taken it, and
  // the traces of Vercel would be gone.
  context.setGlobalContextManager(new StorageContextManager());
  provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(finished)],
  });
  providerRegistered = trace.setGlobalTracerProvider(provider);
});

afterAll(async () => {
  setFailureReporter();
  setLogReporter();
  await Sentry.close(1000);
  await new Promise((resolve) => listener.close(resolve));
  vi.unstubAllEnvs();
});

/** A database error as `pg` builds it: the value is in the text. */
function databaseError(): Error {
  const error = new Error(`duplicate key value (${EMAIL}) violates "x_key"`);
  return Object.assign(error, {
    name: "error",
    code: "23505",
    detail: DETAIL,
    hint: `Try another address: ${EMAIL}`,
    where: `SQL statement "insert ... ${EMAIL}"`,
    table: "members",
    constraint: "x_key",
  });
}

describe("Sentry on the server", () => {
  it("leaves the tracer provider of OpenTelemetry to `registerOTel`", () => {
    const delegate = (
      trace.getTracerProvider() as unknown as { getDelegate(): unknown }
    ).getDelegate();

    expect(providerRegistered).toBe(true);
    expect(delegate).toBe(provider);
  });

  it("keeps only the integrations that group and filter errors", () => {
    const names = Sentry.getClient()
      ?.getOptions()
      .integrations.map((integration) => integration.name);

    expect(names?.length).toBeGreaterThan(0);
    for (const name of names ?? []) {
      expect([
        "EventFilters",
        "InboundFilters",
        "FunctionToString",
        "Dedupe",
        "DistDirRewriteFrames",
        // Puts the error and the log on the trace of the active span.
        "OpenTelemetry",
      ]).toContain(name);
    }
  });

  it("sends the failure of a route: the route, the person, the frames, never what the error says", async () => {
    received.length = 0;
    const routeCall = withApiLog("sync/push", async () => {
      note({ member: "Camille", device: "3fa9c1d2" });
      noteFailure("Sync: the request failed", databaseError());
      return Response.json({ error: "unavailable" }, { status: 503 });
    });

    const response = await routeCall(new Request("http://localhost/api"));
    await Sentry.flush(3000);

    expect(response.status).toBe(503);
    const sent = received.join("\n");
    expect(sent).toContain("Sync: the request failed");
    expect(sent).toContain("sync/push");
    expect(sent).toContain("Camille");
    expect(sent).toContain("3fa9c1d2");
    expect(sent).toContain('"23505"');
    expect(sent).toContain("members");
    expect(sent).toContain("sentry-server.test.ts");
    for (const forbidden of [
      EMAIL,
      DETAIL,
      "duplicate key",
      "Try another",
      "insert ...",
      "127.0.0.1:",
    ]) {
      expect(sent).not.toContain(forbidden);
    }
    // The host name of the machine and its modules are not sent either.
    expect(sent).not.toContain("server_name");
    expect(sent).not.toContain('"modules"');
  });

  it("sends an error that came by another way without its message", async () => {
    received.length = 0;

    Sentry.captureException(new Error(`Refused ${DETAIL}`));
    await Sentry.flush(3000);

    const sent = received.join("\n");
    expect(sent).toContain('"type":"Error"');
    expect(sent).not.toContain(EMAIL);
    expect(sent).not.toContain("Refused");
  });

  it("flushes after the answer, and holds the answer back for nothing", async () => {
    received.length = 0;
    deferred.tasks.length = 0;
    const routeCall = withApiLog("sync/pull", async () => {
      noteFailure("Sync: the request failed", databaseError());
      return Response.json({ error: "unavailable" }, { status: 503 });
    });

    const response = await routeCall(new Request("http://localhost/api"));

    // The answer is out, the flush is handed to the platform and has not run.
    expect(response.status).toBe(503);
    expect(deferred.tasks.length).toBeGreaterThan(0);
    const before = received.join("");

    for (const task of deferred.tasks) await task();

    expect(before).toBe("");
    expect(received.join("\n")).toContain("Sync: the request failed");
  });

  it("flushes anyway when `after` refuses, without throwing", async () => {
    received.length = 0;
    deferred.tasks.length = 0;
    deferred.refuse = true;
    try {
      const routeCall = withApiLog("sync/pull", async () => {
        noteFailure("Sync: the request failed", databaseError());
        return Response.json({ error: "unavailable" }, { status: 503 });
      });

      const response = await routeCall(new Request("http://localhost/api"));
      await vi.waitFor(() =>
        expect(received.join("\n")).toContain("Sync: the request failed"),
      );

      expect(response.status).toBe(503);
      expect(deferred.tasks).toHaveLength(0);
    } finally {
      deferred.refuse = false;
    }
  });

  it("keeps the failure of an idle connection of the pool in the log", async () => {
    received.length = 0;
    deferred.tasks.length = 0;

    await Sentry.flush(3000);
    received.length = 0;
    logFailure("Database: an idle connection failed", databaseError());
    await Sentry.flush(3000);

    expect(deferred.tasks).toHaveLength(0);
    expect(received.join("\n")).not.toContain("idle connection");
    expect(received.join("\n")).not.toContain("23505");
  });
});

/** The items of the envelopes received that hold logs. */
function logsReceived(): {
  trace_id?: string;
  body: string;
  level: string;
  attributes: Record<string, { value: unknown }>;
}[] {
  const items: ReturnType<typeof logsReceived> = [];
  for (const envelope of received) {
    for (const line of envelope.split("\n")) {
      if (!line.includes('"items"')) continue;
      try {
        const payload = JSON.parse(line) as { items?: never[] };
        if (Array.isArray(payload.items)) items.push(...payload.items);
      } catch {
        // A line that is not JSON.
      }
    }
  }
  return items.filter((item) => "body" in (item as object));
}

describe("the logs of the server", () => {
  it("sends the line of a call that succeeded, after the answer, with the fields of the log", async () => {
    await Sentry.flush(3000);
    received.length = 0;
    deferred.tasks.length = 0;
    finished.reset();
    const routeCall = withApiLog("sync/pull", async () => {
      note({ member: "Camille", device: "3fa9c1d2", rows: 3, from: 1, to: 4 });
      return Response.json({ rows: [] });
    });

    const response = await routeCall(new Request("http://localhost/api"));

    expect(response.status).toBe(200);
    // Nothing has left yet: the flush is for after the answer.
    expect(deferred.tasks).toHaveLength(1);
    expect(logsReceived()).toEqual([]);
    await deferred.tasks[0]!();

    const [log] = logsReceived();
    // What the list of Sentry shows: the route, the status and the duration.
    expect(log?.body).toMatch(/^sync\/pull 200 \d+ ms$/);
    expect(log?.body).not.toContain("Camille");
    expect(log?.body).not.toContain("3fa9c1d2");
    expect(log?.level).toBe("info");
    expect(log?.attributes).toMatchObject({
      route: { value: "sync/pull" },
      status: { value: 200 },
      "http.route": { value: "/api/sync/pull" },
      "http.response.status_code": { value: 200 },
      member: { value: "Camille" },
      device: { value: "3fa9c1d2" },
      rows: { value: 3 },
      from: { value: 1 },
      to: { value: 4 },
      "user.id": { value: "3fa9c1d2" },
      "user.name": { value: "Camille" },
    });
    // The same trace as the span of the call: the log is linked to it.
    const [span] = finished.getFinishedSpans();
    expect(span?.name).toBe("api sync/pull");
    expect(log?.trace_id).toBe(span?.spanContext().traceId);
  });

  it("puts the error and the log of a failed call on the same trace, and sends the error once", async () => {
    await Sentry.flush(3000);
    received.length = 0;
    deferred.tasks.length = 0;
    finished.reset();
    const routeCall = withApiLog("sync/push", async () => {
      note({ member: "Camille", device: "3fa9c1d2" });
      noteFailure("Sync: the request failed", databaseError());
      return Response.json({ error: "unavailable" }, { status: 503 });
    });

    await routeCall(new Request("http://localhost/api"));
    for (const task of deferred.tasks) await task();

    const traceId = finished.getFinishedSpans()[0]?.spanContext().traceId;
    expect(traceId).toMatch(/^[0-9a-f]{32}$/);
    const sent = received.join("\n");
    // One event with the trace of the span, two identifiers and nothing else.
    expect(sent.split('"exception"')).toHaveLength(2);
    expect(sent).toContain(`"trace_id":"${traceId}"`);
    const [log] = logsReceived();
    expect(log?.level).toBe("error");
    expect(log?.body).toBe("Sync: the request failed (sync/push)");
    expect(log?.trace_id).toBe(traceId);
    expect(log?.attributes).toMatchObject({
      error: { value: "error" },
      code: { value: "23505" },
      table: { value: "members" },
      constraint: { value: "x_key" },
    });
  });

  it("never says what the error says, in the log either", async () => {
    await Sentry.flush(3000);
    received.length = 0;
    deferred.tasks.length = 0;
    const routeCall = withApiLog("auth/verify", async () => {
      noteFailure("Sign-in: the request failed", databaseError());
      return Response.json({ error: "unavailable" }, { status: 503 });
    });

    await routeCall(new Request("http://localhost/api"));
    for (const task of deferred.tasks) await task();

    const sent = JSON.stringify(logsReceived());
    expect(sent).not.toBe("[]");
    for (const forbidden of [
      EMAIL,
      DETAIL,
      "duplicate key",
      "Try another",
      "insert ...",
      "src/server",
    ]) {
      expect(sent).not.toContain(forbidden);
    }
  });
});

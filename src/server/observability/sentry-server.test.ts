// @vitest-environment node
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

import { trace } from "@opentelemetry/api";
import { BasicTracerProvider } from "@opentelemetry/sdk-trace-base";
import * as Sentry from "@sentry/nextjs";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { logFailure, note, noteFailure, withApiLog } from "./api-log";
import { setFailureReporter } from "./failure-report";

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

/** What reaches "Sentry": a local listener, no outside call. */
const received: string[] = [];
let listener: Server;
let provider: BasicTracerProvider;
let providerRegistered: boolean;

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
  provider = new BasicTracerProvider();
  providerRegistered = trace.setGlobalTracerProvider(provider);
});

afterAll(async () => {
  setFailureReporter();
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
    expect(deferred.tasks).toHaveLength(1);
    const before = received.join("");

    await deferred.tasks[0]!();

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

    logFailure("Database: an idle connection failed", databaseError());
    await Sentry.flush(3000);

    expect(deferred.tasks).toHaveLength(0);
    expect(received).toHaveLength(0);
  });
});

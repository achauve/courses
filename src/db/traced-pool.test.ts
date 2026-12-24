// @vitest-environment node
import { EventEmitter } from "node:events";

import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import type { Pool } from "pg";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";

import { MAX_QUERY_TEXT, tracePool } from "./traced-pool";

const exporter = new InMemorySpanExporter();
const provider = new BasicTracerProvider({
  spanProcessors: [new SimpleSpanProcessor(exporter)],
});

beforeAll(() => {
  trace.setGlobalTracerProvider(provider);
});

afterAll(async () => {
  trace.disable();
  await provider.shutdown();
});

afterEach(() => {
  exporter.reset();
});

type Handler = (...args: unknown[]) => unknown;

/** A pool and a connection that answer with what the test gives them. */
function fakePool(answer: Handler) {
  const calls: unknown[][] = [];
  const query: Handler = (...args) => {
    calls.push(args);
    return answer(...args);
  };
  const client = { query };
  const pool = Object.assign(new EventEmitter(), { query });
  return { pool: pool as unknown as Pool, client, calls };
}

const spans = () => exporter.getFinishedSpans();

/** All that a span says, as text: its name, attributes, status and events. */
const saidBy = (list: ReturnType<typeof spans>) =>
  JSON.stringify(
    list.map(({ name, attributes, status, events }) => ({
      name,
      attributes,
      status,
      events,
    })),
  );

describe("tracePool", () => {
  it("gives a span to a query of a connection: its text, its rows, never its values", async () => {
    const { pool, client, calls } = fakePool(async () => ({
      rowCount: 3,
      rows: [],
    }));
    tracePool(pool);
    pool.emit("connect", client);

    const result = await client.query(
      "select id from dishes where name = $1 and note = $2",
      ["Poulet rôti du dimanche", "camille@example.test"],
    );

    expect(result).toEqual({ rowCount: 3, rows: [] });
    expect(calls).toEqual([
      [
        "select id from dishes where name = $1 and note = $2",
        ["Poulet rôti du dimanche", "camille@example.test"],
      ],
    ]);
    expect(spans()).toHaveLength(1);
    const span = spans()[0]!;
    expect(span.name).toBe("pg select");
    expect(span.attributes).toEqual({
      "db.system.name": "postgresql",
      "db.query.text": "select id from dishes where name = $1 and note = $2",
      "db.response.returned_rows": 3,
    });
    expect(saidBy(spans())).not.toContain("Poulet");
    expect(saidBy(spans())).not.toContain("camille");
  });

  it("traces the queries of the pool itself, and a query given as an object", async () => {
    const { pool } = fakePool(async () => ({ rowCount: 1, rows: [] }));
    tracePool(pool);

    await pool.query({
      text: "update  auth_sessions\n set x = $1",
      values: [1],
    });

    expect(spans()[0]!.attributes["db.query.text"]).toBe(
      "update auth_sessions set x = $1",
    );
    expect(spans()[0]!.name).toBe("pg update");
  });

  it("cuts a long text", async () => {
    const { pool } = fakePool(async () => ({ rowCount: 0, rows: [] }));
    tracePool(pool);

    await pool.query(`select ${"a, ".repeat(400)} 1`);

    const text = spans()[0]!.attributes["db.query.text"] as string;
    expect(text.length).toBe(MAX_QUERY_TEXT + 1);
    expect(text.endsWith("…")).toBe(true);
  });

  it("passes the error as it is, and writes its code and type on the span, not its message", async () => {
    const failure = Object.assign(
      new Error("duplicate key: Key (email)=(camille@example.test)"),
      { name: "error", code: "23505" },
    );
    const { pool, client } = fakePool(async () => {
      throw failure;
    });
    tracePool(pool);
    pool.emit("connect", client);

    await expect(
      client.query("insert into members values ($1)", ["x"]),
    ).rejects.toBe(failure);

    const span = spans()[0]!;
    expect(span.attributes).toMatchObject({
      "db.response.status_code": "23505",
      "error.type": "error",
    });
    expect(span.status.code).toBe(2);
    expect(saidBy(spans())).not.toContain("camille");
    expect(span.events).toEqual([]);
  });

  it("lets a query given a callback, and a submittable, go through untouched", () => {
    const { pool, client, calls } = fakePool(() => undefined);
    tracePool(pool);
    pool.emit("connect", client);
    const callback = () => {};
    const submittable = { text: "select 1", submit: () => {} };

    client.query("select 1", [], callback);
    client.query(submittable);

    expect(calls).toEqual([["select 1", [], callback], [submittable]]);
    expect(spans()).toEqual([]);
  });

  it("patches a connection once, whatever the times it is handed out", async () => {
    const { pool, client, calls } = fakePool(async () => ({ rowCount: 0 }));
    tracePool(pool);
    pool.emit("connect", client);
    pool.emit("connect", client);

    await client.query("select 1");

    expect(calls).toHaveLength(1);
    expect(spans()).toHaveLength(1);
  });

  it("makes the query anyway, once, when the tracing fails", async () => {
    const { pool, client, calls } = fakePool(async () => ({ rowCount: 1 }));
    tracePool(pool);
    pool.emit("connect", client);
    const getTracer = trace.getTracer;
    trace.getTracer = () => {
      throw new Error("tracing is down");
    };
    try {
      const result = await client.query("select 1");
      expect(result).toEqual({ rowCount: 1 });
    } finally {
      trace.getTracer = getTracer;
    }

    expect(calls).toEqual([["select 1"]]);
  });

  it("gives back a query that throws at once, as it threw", () => {
    const failure = new Error("sync");
    const { pool, client } = fakePool(() => {
      throw failure;
    });
    tracePool(pool);
    pool.emit("connect", client);

    expect(() => client.query("select 1")).toThrow(failure);
    expect(spans()).toHaveLength(1);
  });
});

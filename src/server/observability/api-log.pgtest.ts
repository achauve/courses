/**
 * The log and the trace of the API against a real Postgres (ticket #200): the
 * five routes, with the sign-in done for real, and the queries of a real pool.
 * Whatever the household writes, an address, a code or a token must be in none
 * of the lines, and in none of the spans.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { trace } from "@opentelemetry/api";
import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from "@opentelemetry/sdk-trace-base";
import { Pool } from "pg";

import { requireDatabaseUrl } from "@/db/connection";
import { tracePool } from "@/db/traced-pool";
import type { TestDatabase } from "@/db/testing";
import { newId } from "@/lib/model/ids";
import { SYNC_SCHEMA_VERSION } from "@/lib/sync/protocol";
import { memberId, type AuthConfig } from "@/server/auth/config";
import type { MailMessage } from "@/server/auth/mail";
import { createAuthRoutes, type AuthRoutes } from "@/server/auth/routes";
import { requireSession } from "@/server/auth/session";
import { createSyncRoutes, type SyncRoutes } from "@/server/sync/http";
import {
  ALICE,
  TestDevice,
  fields,
  openSyncDatabase,
} from "@/server/sync/testing";

import { setLogSink } from "./api-log";

const ORIGIN = "http://localhost:3000";
const CAMILLE = "camille@example.test";
const SECRET = "test-secret-".padEnd(40, "x");
const DISH = "Poulet rôti du dimanche";
const NOTE = "sans gluten, pour Alex";

let database: TestDatabase;
let auth: AuthRoutes;
let sync: SyncRoutes;
let config: AuthConfig;
let outbox: MailMessage[];
const lines: Record<string, unknown>[] = [];

const connect = async () => ({ client: database.client, release: () => {} });

beforeAll(async () => {
  database = await openSyncDatabase();
  config = {
    members: [
      {
        id: memberId(CAMILLE, SECRET),
        email: CAMILLE,
        displayName: "Camille",
      },
    ],
    secret: SECRET,
    appUrl: "https://courses.example.test",
    admin: null,
    transport: { kind: "capture", outbox: "unused" },
  };
  auth = createAuthRoutes({
    connect,
    readConfig: () => config,
    send: () => async (message) => {
      outbox.push(message);
    },
    defer: (task) => void task(),
  });
  sync = createSyncRoutes(connect, (request) =>
    requireSession(request, { db: database.client, members: config.members }),
  );
});

afterAll(async () => {
  await database.close();
});

beforeEach(() => {
  // The sync routes read the secret from the environment, as in production;
  // the sign-in routes are given the same one by the configuration above.
  vi.stubEnv("AUTH_SECRET", SECRET);
  vi.stubEnv("AUTH_MEMBERS", JSON.stringify({ [CAMILLE]: "Camille" }));
  outbox = [];
  lines.length = 0;
  setLogSink((_level, line) => {
    lines.push(JSON.parse(line));
  });
});

afterEach(() => {
  setLogSink();
  vi.unstubAllEnvs();
});

function post(path: string, body: unknown, cookie?: string): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: ORIGIN,
      "x-real-ip": "198.51.100.42",
      ...(cookie === undefined ? {} : { cookie }),
    },
    body: JSON.stringify(body),
  });
}

/**
 * Signs Camille in, through the routes; gives the code, the cookie and what it
 * holds.
 */
async function signIn(): Promise<{
  code: string;
  cookie: string;
  token: string;
}> {
  const asked = await auth.request(
    post("/api/auth/request", { email: CAMILLE }),
  );
  const { challengeId } = await asked.json();
  const code = / : (\d{6})$/m.exec(outbox.at(-1)!.text)![1]!;
  const verified = await auth.verify(
    post("/api/auth/verify", { challengeId, code }),
  );
  expect(verified.status).toBe(200);
  const cookie = verified.headers.get("set-cookie")!.split(";")[0]!;
  return { code, cookie, token: cookie.split("=")[1]! };
}

describe("the lines of the five routes, with a real database", () => {
  it("says what happened in each call, and nothing of what it carried", async () => {
    const { code, cookie, token } = await signIn();
    const device = new TestDevice(database, ALICE);
    const dishId = newId();
    const create = device.create("dishes", dishId, fields.dish(DISH));
    const edit = device.update("dishes", dishId, { name: NOTE });
    const body = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: device.id,
      mutations: [create, edit],
    };

    const pushed = await sync.push(post("/api/sync/push", body, cookie));
    const again = await sync.push(post("/api/sync/push", body, cookie));
    const pulled = await sync.pull(
      post(
        "/api/sync/pull",
        { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
        cookie,
      ),
    );
    const refused = await sync.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );
    await auth.signOut(post("/api/auth/logout", {}, cookie));

    expect([
      pushed.status,
      again.status,
      pulled.status,
      refused.status,
    ]).toEqual([200, 200, 200, 401]);
    expect(lines.map((line) => [line.route, line.status])).toEqual([
      ["auth/request", 200],
      ["auth/verify", 200],
      ["sync/push", 200],
      ["sync/push", 200],
      ["sync/pull", 200],
      ["sync/pull", 401],
      ["auth/logout", 200],
    ]);
    const [request, verify, push, push2, pull, locked, logout] = lines;
    expect(request).toMatchObject({ result: "sent" });
    expect(request).not.toHaveProperty("member");
    expect(verify).toMatchObject({ result: "accepted", member: "Camille" });
    expect(push).toMatchObject({
      member: "Camille",
      schema: SYNC_SCHEMA_VERSION,
      received: 2,
    });
    expect(
      (push!.applied as number) +
        (push!.conflicts as number) +
        (push!.rejected as number),
    ).toBe(2);
    expect(push2).toMatchObject({ received: 2 });
    expect(pull).toMatchObject({
      member: "Camille",
      schema: SYNC_SCHEMA_VERSION,
      from: 0,
      more: false,
    });
    expect(pull!.rows as number).toBeGreaterThan(0);
    expect(pull!.to as number).toBeGreaterThan(0);
    expect(locked).not.toHaveProperty("member");
    expect(locked).not.toHaveProperty("device");
    expect(logout).not.toHaveProperty("member");
    // The device of the cookie is the same in every call that carries it.
    const devices = new Set(
      [verify, push, push2, pull, logout].map((line) => line!.device),
    );
    expect(devices.size).toBe(1);
    expect([...devices][0]).toMatch(/^[0-9a-f]{8}$/);

    const text = JSON.stringify(lines);
    for (const forbidden of [
      CAMILLE,
      "example.test",
      code,
      token,
      SECRET,
      DISH,
      NOTE,
      "Poulet",
    ]) {
      expect(text).not.toContain(forbidden);
    }
  });

  it("names a failure of the database by its place, not by what it says", async () => {
    const failing = createSyncRoutes(
      async () => ({
        client: {
          query: async () => {
            throw Object.assign(
              new Error(`duplicate key: Key (name)=(${DISH}) for ${CAMILLE}`),
              {
                name: "error",
                code: "23505",
                detail: `Key (name)=(${DISH}) already exists.`,
                constraint: "dishes_pkey",
              },
            );
          },
        } as never,
        release: () => {},
      }),
      async () => ({ userId: config.members[0]!.id, displayName: "Camille" }),
    );

    const response = await failing.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    expect(response.status).toBe(500);
    expect(lines).toEqual([
      expect.objectContaining({
        level: "error",
        route: "sync/pull",
        status: 500,
        member: "Camille",
        msg: "Sync: the request failed",
        error: "error",
        code: "23505",
        constraint: "dishes_pkey",
      }),
    ]);
    const text = JSON.stringify(lines);
    expect(text).not.toContain(DISH);
    expect(text).not.toContain(CAMILLE);
    expect(text).not.toContain("duplicate key");
  });
});

describe("the spans of a real pool", () => {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  let pool: Pool;

  beforeAll(() => {
    trace.setGlobalTracerProvider(provider);
    pool = tracePool(
      new Pool({ connectionString: requireDatabaseUrl(), max: 2 }),
    );
  });

  afterAll(async () => {
    await pool.end();
    trace.disable();
    await provider.shutdown();
  });

  afterEach(() => {
    exporter.reset();
  });

  it("traces a transaction on a connection of the pool, and a query of the pool", async () => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await client.query(
        "select $1::text as value, $2::int as n",
        [CAMILLE, 7],
      );
      await client.query("commit");
      expect(result.rows[0]).toEqual({ value: CAMILLE, n: 7 });
    } finally {
      client.release();
    }
    await pool.query("select generate_series(1, $1::int)", [3]);

    const spans = exporter.getFinishedSpans();
    expect(spans.map((span) => span.attributes["db.query.text"])).toEqual([
      "begin",
      "select $1::text as value, $2::int as n",
      "commit",
      "select generate_series(1, $1::int)",
    ]);
    expect(spans[1]!.attributes["db.response.returned_rows"]).toBe(1);
    expect(spans[3]!.attributes["db.response.returned_rows"]).toBe(3);
    expect(JSON.stringify(spans.map((span) => span.attributes))).not.toContain(
      "camille",
    );
  });

  it("gives the error of the database as it is, and its code to the span, not its message", async () => {
    await expect(pool.query("select $1::int", [CAMILLE])).rejects.toMatchObject(
      { code: "22P02" },
    );

    const [span] = exporter.getFinishedSpans();
    expect(span!.attributes["db.response.status_code"]).toBe("22P02");
    const said = JSON.stringify([span!.attributes, span!.events]);
    expect(said).not.toContain("camille");
  });
});

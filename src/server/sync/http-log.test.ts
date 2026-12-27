// @vitest-environment node
/**
 * The line of log of the two sync routes (ticket #200): what it says, and
 * what it never says. The core of the synchronisation is replaced: only the
 * numbers it gives back are at stake.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SYNC_SCHEMA_VERSION, type PushResponse } from "@/lib/sync/protocol";
import { SESSION_COOKIE } from "@/server/auth/cookies";
import { UnauthenticatedError } from "@/server/auth/session";
import { setLogSink } from "@/server/observability/api-log";

import { createSyncRoutes, type Connect } from "./http";

const pushed = vi.hoisted(() => ({
  processPush: vi.fn(),
}));
const pulled = vi.hoisted(() => ({
  readChanges: vi.fn(),
  recordMember: vi.fn(async () => {}),
}));
vi.mock("./push", () => pushed);
vi.mock("./pull", () => pulled);

const SECRET = "test-secret-".padEnd(40, "x");
const TOKEN = "t".repeat(43);
const CAMILLE = {
  userId: "11111111-1111-4111-8111-111111111111",
  displayName: "Camille",
};
const DISH = "Poulet rôti du dimanche";
const ADDRESS = "camille@example.test";

const lines: Record<string, unknown>[] = [];

beforeEach(() => {
  vi.stubEnv("AUTH_SECRET", SECRET);
  vi.stubEnv("AUTH_MEMBERS", `{"${ADDRESS}":"Camille"}`);
  setLogSink((_level, line) => {
    lines.push(JSON.parse(line));
  });
});

afterEach(() => {
  setLogSink();
  lines.length = 0;
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

const connect: Connect = async () => ({
  client: { query: async () => ({ rows: [] }) } as never,
  release: () => {},
});

function post(path: string, body: unknown, withCookie = true): Request {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: "http://localhost:3000",
      ...(withCookie ? { cookie: `${SESSION_COOKIE}=${TOKEN}` } : {}),
    },
    body: JSON.stringify(body),
  });
}

const mutation = (id: string) => ({
  id,
  table: "dishes",
  rowId: "22222222-2222-4222-8222-222222222222",
  type: "update",
  fields: { name: DISH },
  baseVersion: 1,
  knownVersion: 1,
  actedAt: "2026-12-20T10:00:00.000Z",
});

const ids = [1, 2, 3, 4, 5].map(
  (n) => `00000000-0000-4000-8000-00000000000${n}`,
);

describe("the line of sync/push", () => {
  it("counts what was received and what became of it", async () => {
    const response: PushResponse = {
      results: [
        { id: ids[0]!, status: "applied" },
        { id: ids[1]!, status: "applied" },
        { id: ids[2]!, status: "applied" },
        { id: ids[3]!, status: "conflict" },
        { id: ids[4]!, status: "rejected", reason: DISH },
      ],
      rows: {},
      missing: [],
    };
    pushed.processPush.mockResolvedValue(response);
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.push(
      post("/api/sync/push", {
        schemaVersion: SYNC_SCHEMA_VERSION,
        deviceId: "33333333-3333-4333-8333-333333333333",
        mutations: ids.map(mutation),
      }),
    );

    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual(response);
    expect(lines).toEqual([
      {
        level: "info",
        event: "api",
        route: "sync/push",
        status: 200,
        ms: expect.any(Number),
        member: "Camille",
        device: expect.stringMatching(/^[0-9a-f]{8}$/),
        schema: SYNC_SCHEMA_VERSION,
        received: 5,
        applied: 3,
        conflicts: 1,
        rejected: 1,
      },
    ]);
    const text = JSON.stringify(lines);
    expect(text).not.toContain(DISH);
    expect(text).not.toContain(ADDRESS);
    expect(text).not.toContain(TOKEN);
    expect(text).not.toContain(SECRET);
  });

  it("gives a different identifier to two sessions, and the same one to the same session", async () => {
    pushed.processPush.mockResolvedValue({
      results: [],
      rows: {},
      missing: [],
    });
    const routes = createSyncRoutes(connect, async () => CAMILLE);
    const body = {
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: "33333333-3333-4333-8333-333333333333",
      mutations: [],
    };

    await routes.push(post("/api/sync/push", body));
    await routes.push(post("/api/sync/push", body));
    await routes.push(
      new Request("http://localhost:3000/api/sync/push", {
        method: "POST",
        headers: {
          host: "localhost:3000",
          origin: "http://localhost:3000",
          cookie: `${SESSION_COOKIE}=${"u".repeat(43)}`,
        },
        body: JSON.stringify(body),
      }),
    );

    const devices = lines.map((line) => line.device);
    expect(devices[0]).toBe(devices[1]);
    expect(devices[2]).not.toBe(devices[0]);
  });

  it("names nobody before the session is checked: a 401 has a route and a status only", async () => {
    const routes = createSyncRoutes(connect, async () => {
      throw new UnauthenticatedError();
    });

    const answer = await routes.push(
      post("/api/sync/push", { schemaVersion: SYNC_SCHEMA_VERSION }),
    );

    expect(answer.status).toBe(401);
    expect(lines).toEqual([
      {
        level: "warn",
        event: "api",
        route: "sync/push",
        status: 401,
        ms: expect.any(Number),
      },
    ]);
  });

  it("says the version of a phone that is too old", async () => {
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.push(
      post("/api/sync/push", {
        schemaVersion: 0,
        deviceId: "x",
        mutations: [],
      }),
    );

    expect(answer.status).toBe(426);
    expect(lines[0]).toMatchObject({
      status: 426,
      member: "Camille",
      schema: 0,
    });
  });

  it("names a failure of the database by its place, not by what it says", async () => {
    pushed.processPush.mockRejectedValue(
      Object.assign(
        new Error(`duplicate key: Key (name)=(${DISH}) for ${ADDRESS}`),
        {
          name: "error",
          code: "23505",
          detail: `Key (name)=(${DISH}) already exists.`,
          constraint: "dishes_name_key",
          table: "dishes",
        },
      ),
    );
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.push(
      post("/api/sync/push", {
        schemaVersion: SYNC_SCHEMA_VERSION,
        deviceId: "33333333-3333-4333-8333-333333333333",
        mutations: [mutation(ids[0]!)],
      }),
    );

    expect(answer.status).toBe(500);
    expect(await answer.json()).toEqual({ error: "unavailable" });
    expect(lines).toEqual([
      expect.objectContaining({
        level: "error",
        route: "sync/push",
        status: 500,
        member: "Camille",
        msg: "Sync: the request failed",
        error: "error",
        code: "23505",
        constraint: "dishes_name_key",
        table: "dishes",
      }),
    ]);
    const text = JSON.stringify(lines);
    expect(text).not.toContain(DISH);
    expect(text).not.toContain(ADDRESS);
    expect(text).not.toContain("duplicate key");
  });
});

describe("the line of sync/pull", () => {
  it("counts the rows sent back, and says from which version to which", async () => {
    pulled.readChanges.mockResolvedValue({
      rows: {
        dishes: [{ id: "a" }, { id: "b" }],
        categories: [{ id: "c" }],
      },
      cursor: 1237,
      hasMore: true,
      members: [{ id: "x", displayName: "Camille" }],
    });
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.pull(
      post("/api/sync/pull", {
        schemaVersion: SYNC_SCHEMA_VERSION,
        cursor: 1210,
      }),
    );

    expect(answer.status).toBe(200);
    expect(lines).toEqual([
      {
        level: "info",
        event: "api",
        route: "sync/pull",
        status: 200,
        ms: expect.any(Number),
        member: "Camille",
        device: expect.stringMatching(/^[0-9a-f]{8}$/),
        schema: SYNC_SCHEMA_VERSION,
        rows: 3,
        from: 1210,
        to: 1237,
        more: true,
      },
    ]);
  });

  it("is not changed by a log that fails: the same answer, the same status", async () => {
    pulled.readChanges.mockResolvedValue({
      rows: {},
      cursor: 5,
      hasMore: false,
    });
    setLogSink(() => {
      throw new Error("the log is down");
    });
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    expect(answer.status).toBe(200);
    expect(await answer.json()).toEqual({
      rows: {},
      cursor: 5,
      hasMore: false,
    });
  });

  it("goes on without a device when the configuration cannot be read", async () => {
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("NODE_ENV", "production");
    pulled.readChanges.mockResolvedValue({
      rows: {},
      cursor: 5,
      hasMore: false,
    });
    const routes = createSyncRoutes(connect, async () => CAMILLE);

    const answer = await routes.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    expect(answer.status).toBe(200);
    expect(lines[0]).toMatchObject({ member: "Camille", status: 200 });
    expect(lines[0]).not.toHaveProperty("device");
  });
});

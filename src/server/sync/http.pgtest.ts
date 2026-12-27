/** The sync routes, from the request to Postgres. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "@/db/testing";
import { newId } from "@/lib/model/ids";
import {
  MIN_CLIENT_SCHEMA_VERSION,
  SYNC_SCHEMA_VERSION,
  pullResponseSchema,
  pushResponseSchema,
} from "@/lib/sync/protocol";
import { DEV_SESSION } from "@/server/auth/session";

import { createSyncRoutes, type Connect, type SyncRoutes } from "./http";
import { TestDevice, fields, openSyncDatabase, readRow } from "./testing";

let database: TestDatabase;
/**
 * The routes work through this connection, as the application does in
 * production: a database user that only reads and writes the data (ticket
 * #252). The test prepares and reads the data through `database`.
 */
let runtime: RuntimeDatabase;
let routes: SyncRoutes;
let device: TestDevice;

beforeAll(async () => {
  database = await openSyncDatabase();
  runtime = await openRuntimeDatabase(database);
  routes = createSyncRoutes(
    async () => ({ client: runtime.client, release: () => {} }),
    // Signing in is tested with the auth routes: here, one known identity.
    async () => DEV_SESSION,
  );
  device = new TestDevice(database, DEV_SESSION);
});

afterAll(async () => {
  await runtime.close();
  await database.close();
});

const ORIGIN = "http://localhost:3000";

function post(
  path: string,
  body: unknown,
  headers: Record<string, string> = {},
): Request {
  return new Request(`${ORIGIN}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      host: "localhost:3000",
      origin: ORIGIN,
      ...headers,
    },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const pushBody = (
  mutations: unknown[],
  schemaVersion = SYNC_SCHEMA_VERSION,
) => ({
  schemaVersion,
  deviceId: device.id,
  mutations,
});

describe("POST /api/sync/push and /api/sync/pull", () => {
  it("applies a push in the name of the session, then gives it back on pull", async () => {
    const dishId = newId();
    const before = await routes.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );
    const { cursor } = pullResponseSchema.parse(await before.json());

    const creation = device.create("dishes", dishId, fields.dish("Welsh"));
    const pushed = await routes.push(
      post("/api/sync/push", pushBody([creation])),
    );

    expect(pushed.status).toBe(200);
    expect(pushed.headers.get("cache-control")).toBe("no-store");
    const answer = pushResponseSchema.parse(await pushed.json());
    expect(answer.results).toEqual([{ id: creation.id, status: "applied" }]);
    // The author is the one of the session, never one the request names.
    const { rows } = await database.client.query(
      "select user_id, device_id from sync_journal where mutation_id = $1",
      [creation.id],
    );
    expect(rows).toEqual([
      { user_id: DEV_SESSION.userId, device_id: device.id },
    ]);

    const pulled = await routes.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor }),
    );
    expect(pulled.status).toBe(200);
    const changes = pullResponseSchema.parse(await pulled.json());
    expect(changes.rows).toEqual({
      dishes: [expect.objectContaining({ id: dishId, name: "Welsh" })],
    });
    expect(changes.cursor).toBeGreaterThan(cursor);
    // The name of whoever pulls, for the conflict mentions of the others.
    expect(changes.members).toContainEqual({
      id: DEV_SESSION.userId,
      displayName: DEV_SESSION.displayName,
    });
  });

  it("refuses a client that is too old, and applies nothing", async () => {
    const creation = device.create("dishes", newId(), fields.dish("Vieux"));

    for (const request of [
      post("/api/sync/push", pushBody([creation], 0)),
      // Version 3 refuses a whole pull holding a pictogram it does not know
      // (ticket #95): it is told to update rather than stopped by an error.
      post("/api/sync/pull", { schemaVersion: 3, cursor: 0 }),
      // An old client may send a request of another shape altogether.
      post("/api/sync/push", { schemaVersion: 0, changes: "legacy" }),
      post("/api/sync/pull", { schemaVersion: 0, since: "legacy" }),
    ]) {
      const response =
        await routes[request.url.endsWith("push") ? "push" : "pull"](request);
      expect(response.status).toBe(426);
      expect(await response.json()).toEqual({
        error: "client_too_old",
        minSchemaVersion: MIN_CLIENT_SCHEMA_VERSION,
      });
    }
    expect(await readRow(database, "dishes", creation.rowId)).toBeUndefined();
    const { rows } = await database.client.query(
      "select 1 from sync_journal where mutation_id = $1",
      [creation.id],
    );
    expect(rows).toEqual([]);

    // Once up to date, the same queue goes through.
    const response = await routes.push(
      post("/api/sync/push", pushBody([creation])),
    );
    expect((await response.json()).results).toEqual([
      { id: creation.id, status: "applied" },
    ]);
  });

  it.each([
    ["not JSON", "{ nope"],
    ["without a version", { deviceId: newId(), mutations: [] }],
    ["without a device", { schemaVersion: SYNC_SCHEMA_VERSION, mutations: [] }],
    [
      "with a mutation that has no identifier",
      {
        schemaVersion: SYNC_SCHEMA_VERSION,
        deviceId: newId(),
        mutations: [{ table: "dishes" }],
      },
    ],
  ])("answers 400 to a push %s", async (_name, body) => {
    const response = await routes.push(post("/api/sync/push", body));

    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: "invalid_request" });
  });

  it("answers 400 to a pull with an invalid cursor", async () => {
    const response = await routes.pull(
      post("/api/sync/pull", {
        schemaVersion: SYNC_SCHEMA_VERSION,
        cursor: -1,
      }),
    );

    expect(response.status).toBe(400);
  });

  it("refuses a request sent from another site", async () => {
    const creation = device.create("dishes", newId(), fields.dish("Pirate"));
    const response = await routes.push(
      post("/api/sync/push", pushBody([creation]), {
        origin: "https://evil.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: "forbidden_origin" });
    expect(await readRow(database, "dishes", creation.rowId)).toBeUndefined();
  });

  it("answers 503 when the database cannot be reached", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const connect: Connect = () => Promise.reject(new Error("ECONNREFUSED"));
    const response = await createSyncRoutes(
      connect,
      async () => DEV_SESSION,
    ).pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: "unavailable" });
    errors.mockRestore();
  });

  it("answers 500 without details when a request fails, and frees the connection", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const release = vi.fn();
    const connect: Connect = async () => ({
      client: {
        query: () => Promise.reject(new Error("secret detail")),
      } as never,
      release,
    });
    const response = await createSyncRoutes(
      connect,
      async () => DEV_SESSION,
    ).pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain("secret");
    expect(release).toHaveBeenCalledOnce();
    errors.mockRestore();
  });
});

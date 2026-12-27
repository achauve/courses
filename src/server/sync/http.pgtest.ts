/** The sync routes, from the request to Postgres. */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { STATEMENT_TIMEOUT_MS } from "@/db/bounded";
import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "@/db/testing";
import { newId } from "@/lib/model/ids";
import { RECIPE_URL_MAX_LENGTH } from "@/lib/model/recipe-url";
import { LABEL_MAX_LENGTH, dishFieldsSchema } from "@/lib/model/schema";
import {
  MIN_CLIENT_SCHEMA_VERSION,
  PUSH_BATCH_SIZE,
  SYNC_SCHEMA_VERSION,
  pullResponseSchema,
  pushResponseSchema,
} from "@/lib/sync/protocol";
import { DEV_SESSION } from "@/server/auth/session";

import {
  MAX_BODY_BYTES,
  createSyncRoutes,
  type Connect,
  type SyncRoutes,
} from "./http";
import { MAX_FIELDS_BYTES } from "./push";
import {
  TestDevice,
  at,
  fields,
  mealDish,
  openSyncDatabase,
  plannedItem,
  readRow,
} from "./testing";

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
      // Version 4 would see a merged dish as deleted, and leave what its
      // meals need out of the shopping list (ticket #275).
      post("/api/sync/pull", { schemaVersion: 4, cursor: 0 }),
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

describe("what a request may weigh", () => {
  /** The longest dish a screen can write, in bytes once in JSON. */
  const longestDish = () => {
    const start = "https://example.test/";
    return dishFieldsSchema.parse({
      // Six bytes each: a control character is escaped.
      name: "\u0001".repeat(LABEL_MAX_LENGTH),
      recipeUrl: start + "漢".repeat(RECIPE_URL_MAX_LENGTH - start.length),
      course: "starter",
      defaultStoreId: null,
      mergedInto: null,
    });
  };

  /** The routes on a connection that times each statement it runs. */
  function timedRoutes() {
    const durations: number[] = [];
    const client = {
      query: async (...args: Parameters<TestDatabase["client"]["query"]>) => {
        const start = performance.now();
        try {
          return await runtime.client.query(...args);
        } finally {
          durations.push(performance.now() - start);
        }
      },
    } as never;
    return {
      durations,
      routes: createSyncRoutes(
        async () => ({ client, release: () => {} }),
        async () => DEV_SESSION,
      ),
    };
  }

  async function expectAllApplied(mutations: unknown[]) {
    const { durations, routes: timed } = timedRoutes();
    const text = JSON.stringify(pushBody(mutations));

    const response = await timed.push(post("/api/sync/push", text));

    expect(response.status).toBe(200);
    const { results } = pushResponseSchema.parse(await response.json());
    expect(results).toHaveLength(mutations.length);
    const refused = results.filter(({ status }) => status !== "applied");
    expect(refused).toEqual([]);
    // Far from the limit: a full push cannot be stopped each time by it.
    expect(Math.max(...durations)).toBeLessThan(STATEMENT_TIMEOUT_MS / 5);
    return Buffer.byteLength(text);
  }

  it("takes a full push of the longest mutations a screen can write", async () => {
    const dish = longestDish();
    const mutations = Array.from({ length: PUSH_BATCH_SIZE }, () =>
      device.create("dishes", newId(), dish),
    );

    const size = await expectAllApplied(mutations);

    expect(size).toBeLessThan(MAX_BODY_BYTES.push);
    expect(Buffer.byteLength(JSON.stringify(dish))).toBeLessThan(
      MAX_FIELDS_BYTES / 2,
    );
  });

  it("takes a full push of ticks", async () => {
    const dishId = newId();
    const meal = mealDish("2026-12-21", "dinner", dishId);
    const ingredients = Array.from({ length: PUSH_BATCH_SIZE }, () => newId());
    await device.apply(
      device.create("dishes", dishId, fields.dish("Buffet")),
      device.create("mealDishes", meal.id, meal.fields),
      ...ingredients.map((id, index) =>
        device.create(
          "dishIngredients",
          id,
          fields.ingredient(dishId, `Article ${index}`, index + 1),
        ),
      ),
    );
    await device.sync();

    await expectAllApplied(
      ingredients.map((id) => {
        const item = plannedItem(meal.id, id, true, at("10:00"));
        return device.create("shoppingItems", item.id, item.fields);
      }),
    );
  });

  it("takes a full push that moves a meal, with what was done on its articles", async () => {
    const dishId = newId();
    const from = mealDish("2026-12-23", "dinner", dishId);
    const to = mealDish("2026-12-24", "dinner", dishId);
    const ingredients = Array.from({ length: PUSH_BATCH_SIZE - 2 }, () =>
      newId(),
    );
    const ticks = (mealDishRowId: string) =>
      ingredients.map((id) => {
        const item = plannedItem(mealDishRowId, id, true, at("09:00"));
        return device.create("shoppingItems", item.id, item.fields);
      });
    await device.apply(
      device.create("dishes", dishId, fields.dish("Banquet")),
      device.create("mealDishes", from.id, from.fields),
      ...ingredients.map((id, index) =>
        device.create(
          "dishIngredients",
          id,
          fields.ingredient(dishId, `Denrée ${index}`, index + 1),
        ),
      ),
    );
    await device.apply(...ticks(from.id));
    await device.sync();

    // A move is never sent in parts below this size.
    await expectAllApplied([
      device.create("mealDishes", to.id, to.fields),
      ...ticks(to.id),
      { ...device.remove("mealDishes", from.id), movedTo: to.id },
    ]);
  });

  it("answers 413 to a larger one, and applies nothing of it", async () => {
    const creation = device.create("dishes", newId(), fields.dish("Lourd"));
    const text = JSON.stringify(pushBody([creation]));

    const pushed = await routes.push(
      post("/api/sync/push", text.padEnd(MAX_BODY_BYTES.push + 1)),
    );
    const pulled = await routes.pull(
      post(
        "/api/sync/pull",
        JSON.stringify({
          schemaVersion: SYNC_SCHEMA_VERSION,
          cursor: 0,
        }).padEnd(MAX_BODY_BYTES.pull + 1),
      ),
    );

    for (const response of [pushed, pulled]) {
      expect(response.status).toBe(413);
      expect(await response.json()).toEqual({ error: "too_large" });
    }
    expect(await readRow(database, "dishes", creation.rowId)).toBeUndefined();
  });

  it("refuses alone a mutation whose fields are too large, and keeps none of it", async () => {
    const dishId = newId();
    const before = device.create("dishes", dishId, fields.dish("Avant"));
    const large = device.update("dishes", dishId, {
      name: "x".repeat(MAX_FIELDS_BYTES),
    });
    const after = device.create("dishes", newId(), fields.dish("Après"));

    const response = await routes.push(
      post("/api/sync/push", pushBody([before, large, after])),
    );

    const answer = pushResponseSchema.parse(await response.json());
    expect(answer.results).toEqual([
      { id: before.id, status: "applied" },
      { id: large.id, status: "rejected", reason: "fields_too_large" },
      { id: after.id, status: "applied" },
    ]);
    // The device takes the row of the server back.
    expect(answer.rows.dishes).toContainEqual(
      expect.objectContaining({ id: dishId, name: "Avant" }),
    );
    const { rows } = await database.client.query(
      "select 1 from sync_journal where mutation_id = $1",
      [large.id],
    );
    expect(rows).toEqual([]);
  });
});

describe("how long the database may work for a request", () => {
  /** The limit in force before each statement outside of `begin`. */
  function watchedRoutes() {
    const seen: { sql: string; limit: number }[] = [];
    const client = {
      query: async (...args: Parameters<TestDatabase["client"]["query"]>) => {
        const sql = String(args[0]).trim();
        if (!sql.startsWith("begin")) {
          const { rows } = await runtime.client.query(
            `select setting::int as limit from pg_settings
             where name = 'statement_timeout'`,
          );
          seen.push({ sql, limit: rows[0].limit });
        }
        return runtime.client.query(...args);
      },
    } as never;
    return {
      seen,
      routes: createSyncRoutes(
        async () => ({ client, release: () => {} }),
        async () => DEV_SESSION,
      ),
    };
  }

  it("bounds every statement: 15 s to wait for another push, 5 s for the rest", async () => {
    const { seen, routes: watched } = watchedRoutes();
    const creation = device.create("dishes", newId(), fields.dish("Borné"));

    await watched.push(post("/api/sync/push", pushBody([creation])));
    await watched.pull(
      post("/api/sync/pull", { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 }),
    );

    const lock = seen.filter(({ sql }) => sql.includes("advisory_xact_lock"));
    expect(lock.map(({ limit }) => limit)).toEqual([15_000]);
    // The statement that sets the limit of the next ones still has the first.
    const others = seen.filter(
      ({ sql }) =>
        !sql.includes("advisory_xact_lock") && !sql.startsWith("set local"),
    );
    expect(others.length).toBeGreaterThan(10);
    expect(new Set(others.map(({ limit }) => limit))).toEqual(new Set([5_000]));
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { LocalDb } from "@/lib/local-db/db";
import { addInitialCategories } from "@/lib/local-db/init";
import {
  REREAD_FROM,
  advanceCursor,
  markSessionRefused,
  readAccount,
  readCursor,
  readDeviceId,
  readDeviceLock,
  readSignedOut,
  readUnreadableRows,
  storeAccount,
} from "@/lib/local-db/meta";
import { listPendingMutations } from "@/lib/local-db/mutations";
import { readSnapshot, selectShoppingList } from "@/lib/local-db/queries";
import { purgeDevice } from "@/lib/local-db/purge";
import { createLocalStore, type LocalStore } from "@/lib/local-db/store";
import { TEST_ACCOUNT, createTestDb } from "@/lib/local-db/testing";
import { write } from "@/lib/local-db/write";
import {
  conflictCopyId,
  householdSettingsId,
  newId,
  plannedShoppingItemId,
  shoppingDishId,
} from "@/lib/model/ids";
import { newRowDefaults, type Dish } from "@/lib/model/schema";
import { compareLines } from "@/lib/model/shopping-list";

import { attachMonitor } from "@/lib/monitoring/identity";
import {
  SYNC_REQUEST_TIMEOUT,
  createSyncEngine,
  type SyncEngine,
  type SyncStatus,
} from "./engine";
import {
  PUSH_BATCH_SIZE,
  SYNC_PATHS,
  SYNC_SCHEMA_VERSION,
  type MutationResult,
  type PullResponse,
  type PushResponse,
  type PushedMutation,
} from "./protocol";

const NOW = "2026-12-20T10:00:00.000Z";
const ALICE = "a11ce000-0000-4000-8000-000000000001";

/** A dish as the server sends it. */
function serverDish(id: string, name: string, serverVersion: number): Dish {
  return {
    ...newRowDefaults(),
    id,
    name,
    recipeUrl: null,
    course: "main",
    defaultStoreId: null,
    mergedInto: null,
    serverVersion,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

interface PushBody {
  schemaVersion: number;
  deviceId: string;
  mutations: PushedMutation[];
}

type Handler<Body, Answer> = (
  body: Body,
) => Answer | Response | Promise<Answer | Response>;

/** A server played by the test: it records the requests it receives. */
class FakeServer {
  readonly requests: { path: string; body: unknown }[] = [];
  onPush: Handler<PushBody, PushResponse> = ({ mutations }) => ({
    results: mutations.map(({ id }) => ({ id, status: "applied" })),
    rows: {},
    missing: [],
  });
  onPull: Handler<{ cursor: number }, PullResponse> = ({ cursor }) => ({
    rows: {},
    cursor,
    hasMore: false,
  });

  readonly fetch = vi.fn<typeof fetch>(async (input, init) => {
    const path = String(input);
    const body = JSON.parse(String(init?.body)) as never;
    this.requests.push({ path, body });
    const answer = await (path === SYNC_PATHS.push
      ? this.onPush(body)
      : this.onPull(body));
    return answer instanceof Response ? answer : Response.json(answer);
  });

  get pushes(): PushBody[] {
    return this.requests
      .filter((request) => request.path === SYNC_PATHS.push)
      .map((request) => request.body as PushBody);
  }

  get pulls(): number {
    return this.requests.filter((request) => request.path === SYNC_PATHS.pull)
      .length;
  }
}

const refusal = (status: number, error: string) =>
  Response.json({ error }, { status });

let db: LocalDb;
let store: LocalStore;
let server: FakeServer;
let online: boolean;
let engine: SyncEngine;
let stop: (() => void) | undefined;

function createEngine(
  options: {
    pollInterval?: number;
    requestTimeout?: number;
    db?: LocalDb;
  } = {},
): SyncEngine {
  return createSyncEngine({
    db: options.db ?? db,
    fetch: server.fetch,
    isOnline: () => online,
    now: () => new Date(NOW),
    writeDelay: 5,
    pollInterval: options.pollInterval ?? 60_000,
    requestTimeout: options.requestTimeout,
  });
}

beforeEach(() => {
  db = createTestDb();
  store = createLocalStore(db, { now: () => new Date(NOW) });
  server = new FakeServer();
  online = true;
  engine = createEngine();
  stop = undefined;
});

afterEach(async () => {
  stop?.();
  await engine.sync();
  await db.delete();
  vi.restoreAllMocks();
});

/** The statuses the engine goes through, as a listener sees them. */
function recordStatuses(): SyncStatus[] {
  const statuses: SyncStatus[] = [];
  engine.subscribe(() => statuses.push(engine.getState().status));
  return statuses;
}

describe("a sync", () => {
  it("does not claim to be up to date before it has run", () => {
    expect(engine.getState()).toEqual({
      status: "syncing",
      failure: null,
      lastSyncedAt: null,
    });
  });

  it("sends the queue in order, then asks what changed", async () => {
    const first = await store.categories.create({ label: "Soupes" });
    await store.categories.rename(first, "Potages");
    const pending = await listPendingMutations(db);

    await engine.sync();

    expect(server.requests.map((request) => request.path)).toEqual([
      SYNC_PATHS.push,
      SYNC_PATHS.pull,
    ]);
    // Beside the body, whether the application is installed (ticket #220).
    for (const [, init] of server.fetch.mock.calls) {
      expect(init?.headers).toMatchObject({ "X-Courses-Display": "browser" });
    }
    const [push] = server.pushes;
    expect(push).toEqual({
      schemaVersion: SYNC_SCHEMA_VERSION,
      deviceId: await readDeviceId(db),
      // What the server needs, without the keys of the local queue.
      mutations: pending.map((mutation) => ({
        id: mutation.id,
        table: mutation.table,
        rowId: mutation.rowId,
        type: mutation.type,
        fields: mutation.fields,
        baseVersion: mutation.baseVersion,
        knownVersion: mutation.knownVersion,
        actedAt: mutation.actedAt,
      })),
    });
    expect(push!.mutations.map((mutation) => mutation.type)).toEqual([
      "create",
      "update",
    ]);
    expect(await listPendingMutations(db)).toEqual([]);
    expect(engine.getState()).toEqual({
      status: "synced",
      failure: null,
      lastSyncedAt: NOW,
    });
  });

  it("keeps the same device identifier from one sync to the next", async () => {
    await store.categories.create({ label: "Un" });
    await engine.sync();
    await store.categories.create({ label: "Deux" });
    await createEngine().sync();

    const [first, second] = server.pushes;
    expect(first!.deviceId).toMatch(/^[0-9a-f-]{36}$/);
    expect(second!.deviceId).toBe(first!.deviceId);
  });

  it("sends a long queue in several requests, still in order", async () => {
    const count = PUSH_BATCH_SIZE + 3;
    for (let index = 0; index < count; index += 1) {
      await store.categories.create({ label: `Catégorie ${index}` });
    }
    const queued = (await listPendingMutations(db)).map(({ id }) => id);

    await engine.sync();

    expect(server.pushes.map((push) => push.mutations.length)).toEqual([
      PUSH_BATCH_SIZE,
      3,
    ]);
    expect(
      server.pushes.flatMap((push) => push.mutations.map(({ id }) => id)),
    ).toEqual(queued);
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("sends ordinary creations a server of the previous version takes, after a rollback (ticket #138)", async () => {
    // Columns the server of before #138 does not know.
    const unknownBefore = ["notUrgent", "notUrgentAt"];
    const salt = await store.shopping.addItem({ label: "Sel", storeId: null });
    const withIngredient = await store.dishes.save({
      name: "Plat",
      categoryIds: [],
      ingredients: [
        { label: "Câpres", defaultStoreId: null },
        { label: "Ail", defaultStoreId: null },
      ],
    });
    const without = await store.dishes.save({
      name: "Plat sans ingrédient",
      categoryIds: [],
      ingredients: [],
    });
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [
      withIngredient,
      without,
    ]);
    const lines = selectShoppingList(
      await readSnapshot(db),
      "2026-12-21",
    ).lines;
    const line = (label: string) => lines.find((item) => item.label === label)!;
    const market = await store.stores.create({ label: "Marché" });
    await store.shopping.setChecked(line("Câpres"), true);
    await store.shopping.setChecked(line("Plat sans ingrédient"), true);
    await store.shopping.moveToStore(line("Ail"), market);
    // Queued locally with the two columns, empty.
    expect(
      (await listPendingMutations(db)).find((m) => m.rowId === salt)!.fields,
    ).toMatchObject({ notUrgent: null, notUrgentAt: null });

    await engine.sync();

    const creations = server.pushes
      .flatMap((push) => push.mutations)
      .filter(
        (mutation) =>
          (mutation as { type: string }).type === "create" &&
          ["shoppingItems", "shoppingDishes"].includes(
            (mutation as { table: string }).table,
          ),
      ) as unknown as { table: string; fields: Record<string, unknown> }[];
    expect(creations.map((mutation) => mutation.table).sort()).toEqual([
      "shoppingDishes",
      "shoppingItems",
      "shoppingItems",
      "shoppingItems",
    ]);
    for (const { fields } of creations) {
      for (const name of unknownBefore) expect(fields).not.toHaveProperty(name);
    }
  });

  it("stores the rows of the server and remembers how far it has read", async () => {
    const dishId = newId();
    server.onPull = ({ cursor }) =>
      cursor === 0
        ? {
            rows: { dishes: [serverDish(dishId, "Gratin", 7)] },
            cursor: 7,
            hasMore: false,
          }
        : { rows: {}, cursor, hasMore: false };

    await engine.sync();
    await engine.sync();

    expect(await db.dishes.get(dishId)).toMatchObject({
      name: "Gratin",
      serverVersion: 7,
    });
    expect(await readCursor(db)).toBe(7);
    expect(server.requests.map((request) => request.body)).toEqual([
      { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 0 },
      { schemaVersion: SYNC_SCHEMA_VERSION, cursor: 7 },
    ]);
    // Nothing the server sends becomes a mutation.
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("keeps a pictogram only a later version knows, and keeps syncing", async () => {
    const category = {
      ...newRowDefaults(),
      id: newId(),
      label: "Aubergines",
      color: "plum" as const,
      icon: "eggplant",
      serverVersion: 1,
      createdAt: NOW,
      updatedAt: NOW,
    };
    server.onPull = ({ cursor }) =>
      cursor === 0
        ? {
            rows: {
              categories: [category],
              dishes: [serverDish(newId(), "Moussaka", 2)],
            },
            cursor: 2,
            hasMore: false,
          }
        : { rows: {}, cursor, hasMore: false };

    await engine.sync();

    expect(engine.getState().status).toBe("synced");
    expect(await db.categories.get(category.id)).toEqual(category);
    expect(await db.dishes.count()).toBe(1);
    expect(await readCursor(db)).toBe(2);

    // Renamed here, it sends its name only.
    await store.categories.rename(category.id, "Légumes du soleil");
    expect((await listPendingMutations(db)).at(-1)?.fields).toEqual({
      label: "Légumes du soleil",
    });
    expect(await db.categories.get(category.id)).toMatchObject({
      icon: "eggplant",
    });
  });

  it("reads the changes page by page", async () => {
    const ids = [newId(), newId(), newId()];
    server.onPull = ({ cursor }) => ({
      rows: {
        dishes: [serverDish(ids[cursor]!, `Plat ${cursor}`, cursor + 1)],
      },
      cursor: cursor + 1,
      hasMore: cursor < 2,
    });

    await engine.sync();

    expect(server.pulls).toBe(3);
    expect(await db.dishes.count()).toBe(3);
    expect(await readCursor(db)).toBe(3);
  });

  it("reads everything again after an update, the cursor staying what the gestures know", async () => {
    // The local database of the previous version, once upgraded (version 6).
    await advanceCursor(db, 40);
    await db.meta.put({ key: REREAD_FROM, value: 0 });
    const ids = [newId(), newId(), newId()];
    const pages = [0, 20, 40];
    server.onPull = ({ cursor }) => {
      const page = pages.indexOf(cursor);
      return {
        rows: { dishes: [serverDish(ids[page]!, `Plat ${page}`, cursor + 1)] },
        cursor: page < 2 ? pages[page + 1]! : 41,
        hasMore: page < 2,
      };
    };
    const known: number[] = [];
    server.onPush = ({ mutations }) => {
      known.push(...mutations.map((mutation) => mutation.knownVersion));
      return {
        results: mutations.map(({ id }) => ({ id, status: "applied" })),
        rows: {},
        missing: [],
      };
    };

    // A gesture made before the reading again knows what the cursor says.
    await store.categories.create({ label: "Végétarien" });
    await engine.sync();

    expect(known).toEqual([40]);
    expect(
      server.requests
        .filter((request) => request.path === SYNC_PATHS.pull)
        .map((request) => (request.body as { cursor: number }).cursor),
    ).toEqual([0, 20, 40]);
    expect(await db.dishes.count()).toBe(3);
    expect(await readCursor(db)).toBe(41);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();

    // The reading again is over: the next sync starts from the cursor.
    await engine.sync();
    expect((server.requests.at(-1)!.body as { cursor: number }).cursor).toBe(
      41,
    );
  });

  it("keeps the order of an import once pushed, though the pull that follows fails (ticket #158)", async () => {
    // Not in the order of the alphabet: that order would be the wrong one.
    const labels = ["Thym", "Ail", "Riz", "Beurre"];
    await store.shopping.addItems(labels, null);
    let version = 100;
    // As the server does: one push, one `createdAt`, and the order of
    // creation numbered in the order of the queue, sent with the rows.
    server.onPush = async ({ mutations }) => ({
      results: mutations.map(({ id }) => ({ id, status: "applied" })),
      rows: {
        shoppingItems: await Promise.all(
          mutations.map(async (mutation) => ({
            ...(await db.shoppingItems.get(mutation.rowId))!,
            createdAt: NOW,
            updatedAt: NOW,
            createdVersion: ++version,
            serverVersion: ++version,
          })),
        ),
      },
      missing: [],
    });
    server.onPull = () => refusal(503, "unavailable");

    await engine.sync();

    expect(server.pulls).toBe(1);
    expect(engine.getState().status).not.toBe("synced");
    // Out of the queue: the order now comes from the rows of the push.
    expect(await listPendingMutations(db)).toEqual([]);
    const items = await db.shoppingItems.toArray();
    expect(items.every((item) => typeof item.createdVersion === "number")).toBe(
      true,
    );
    const lines = selectShoppingList(
      await readSnapshot(db),
      "2026-12-21",
    ).lines;
    expect([...lines].sort(compareLines).map((line) => line.label)).toEqual(
      labels,
    );
  });

  it("keeps how far a reading again has got when a page fails", async () => {
    await advanceCursor(db, 40);
    await db.meta.put({ key: REREAD_FROM, value: 0 });
    server.onPull = ({ cursor }) =>
      cursor === 0
        ? { rows: {}, cursor: 20, hasMore: true }
        : refusal(500, "unavailable");

    await engine.sync();

    expect(await db.meta.get(REREAD_FROM)).toEqual({
      key: REREAD_FROM,
      value: 20,
    });
    expect(await readCursor(db)).toBe(40);
  });

  it("replaces the rows the device created by itself with those of the server", async () => {
    // The initial categories exist on every device before the first sync.
    await addInitialCategories(db);
    const [category] = await db.categories.toArray();
    expect(category).toMatchObject({ serverVersion: null });
    server.onPull = () => ({
      rows: {
        categories: [
          { ...category!, serverVersion: 3, createdAt: NOW, updatedAt: NOW },
        ],
      },
      cursor: 3,
      hasMore: false,
    });

    await engine.sync();

    expect(await db.categories.get(category!.id)).toMatchObject({
      serverVersion: 3,
      createdAt: NOW,
    });
  });

  it("never goes back to an older version of a row", async () => {
    const dishId = newId();
    await db.dishes.add(serverDish(dishId, "Récent", 9));
    server.onPull = () => ({
      rows: { dishes: [serverDish(dishId, "Ancien", 4)] },
      cursor: 4,
      hasMore: false,
    });

    await engine.sync();

    expect(await db.dishes.get(dishId)).toMatchObject({ name: "Récent" });
  });
});

describe("the traces of a sync, for Sentry", () => {
  afterEach(() => {
    attachMonitor({ identify: vi.fn(), forget: vi.fn() });
  });

  it("runs every cycle in a trace of its own, and the calls of the cycle inside it", async () => {
    let open = 0;
    let traces = 0;
    const calls: number[] = [];
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: async (work) => {
        traces += 1;
        open += 1;
        try {
          return await work();
        } finally {
          open -= 1;
        }
      },
    });
    server.fetch.mockImplementation(async (_input, init) => {
      calls.push(open);
      return Response.json(
        JSON.parse(String(init?.body)).cursor === undefined
          ? { results: [], rows: {}, missing: [] }
          : { rows: {}, cursor: 0, hasMore: false },
      );
    });

    await engine.sync();
    await engine.sync();
    await engine.sync();

    expect(traces).toBe(3);
    expect(calls.length).toBeGreaterThanOrEqual(3);
    // Every call of the server was made while a trace was open.
    expect(calls.every((count) => count === 1)).toBe(true);
  });

  it("changes nothing of what the sync does when Sentry fails before it runs", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: () => {
        throw new Error("boom");
      },
    });

    await engine.sync();

    expect(engine.getState().status).toBe("synced");
    expect(server.pulls).toBe(1);
  });

  it("stays offline as before: nothing is asked of the server", async () => {
    attachMonitor({
      identify: vi.fn(),
      forget: vi.fn(),
      newTrace: (work) => work(),
    });
    online = false;

    await engine.sync();

    expect(engine.getState().status).toBe("offline");
    expect(server.requests).toEqual([]);
  });
});

describe("pending mutations replayed on the state of the server", () => {
  it("keeps a local modification on top of the row the server sends", async () => {
    const storeId = newId();
    await db.stores.add({
      ...newRowDefaults(),
      id: storeId,
      label: "Marché",
      position: 1,
      serverVersion: 2,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await store.stores.rename(storeId, "Marché du samedi");
    // The push fails; the pull of another tab brought a newer version.
    const { applyPullResponse } = await import("./apply");
    await applyPullResponse(db, {
      rows: {
        stores: [
          {
            ...newRowDefaults(),
            id: storeId,
            label: "Marché",
            position: 5,
            serverVersion: 8,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: 8,
      hasMore: false,
    });

    // The position of the server, the label still waiting to be sent.
    expect(await db.stores.get(storeId)).toMatchObject({
      label: "Marché du samedi",
      position: 5,
      serverVersion: 8,
    });
    // The mutation keeps the version it was made on.
    expect(await listPendingMutations(db)).toMatchObject([
      { rowId: storeId, baseVersion: 2, fields: { label: "Marché du samedi" } },
    ]);
  });

  it("keeps the household's other choice under a pending creation of the settings (ticket #127)", async () => {
    const { applyPullResponse } = await import("./apply");
    const storeId = newId();
    // Chosen here before the settings of the server have arrived: the
    // creation leaves the length empty.
    await store.settings.setPlanLength(14);
    await applyPullResponse(db, {
      rows: {
        householdSettings: [
          {
            ...newRowDefaults(),
            id: householdSettingsId(),
            defaultStoreId: storeId,
            defaultStoreChosenAt: NOW,
            planLength: 10,
            planLengthChosenAt: "2026-12-19T09:00:00.000Z",
            serverVersion: 4,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: 4,
      hasMore: false,
    });

    // The store of the server, the length still waiting to be sent.
    expect(await db.householdSettings.get(householdSettingsId())).toMatchObject(
      { defaultStoreId: storeId, defaultStoreChosenAt: NOW, planLength: 14 },
    );
  });

  it("keeps the check of the server under a pending creation « pas urgent » (ticket #138)", async () => {
    const { applyPullResponse } = await import("./apply");
    const dishId = await store.dishes.save({
      name: "Plat",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: null }],
    });
    const ingredient = (await db.dishIngredients.toArray())[0];
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [
      dishId,
    ]);
    const mealDish = (await db.mealDishes.toArray())[0];
    const id = plannedShoppingItemId(mealDish.id, ingredient.id);
    // Marked here before the state of the server has arrived: the creation
    // gives the article as not checked, without a time.
    await store.shopping.setNotUrgent(
      {
        sources: [
          {
            kind: "planned",
            itemId: id,
            mealDishId: mealDish.id,
            dishIngredientId: ingredient.id,
            dishId,
            dishName: "Plat",
            date: mealDish.date,
            slot: mealDish.slot,
            checked: false,
            notUrgent: false,
          },
        ],
      },
      true,
    );
    await applyPullResponse(db, {
      rows: {
        shoppingItems: [
          {
            ...newRowDefaults(),
            id,
            kind: "planned",
            label: null,
            mealDishId: mealDish.id,
            dishIngredientId: ingredient.id,
            storeId: null,
            storeOverridden: false,
            checked: true,
            checkedAt: "2026-12-19T09:00:00.000Z",
            notUrgent: null,
            notUrgentAt: null,
            removed: null,
            removedAt: null,
            serverVersion: 4,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: 4,
      hasMore: false,
    });

    // Checked on the other device, the mark still waiting to be sent.
    expect(await db.shoppingItems.get(id)).toMatchObject({
      checked: true,
      checkedAt: "2026-12-19T09:00:00.000Z",
      notUrgent: true,
    });
  });

  it("keeps the store of the server under a pending creation that checks (ticket #148)", async () => {
    const { applyPullResponse } = await import("./apply");
    const dishId = await store.dishes.save({
      name: "Plat",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: null }],
    });
    const ingredient = (await db.dishIngredients.toArray())[0];
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [
      dishId,
    ]);
    const mealDish = (await db.mealDishes.toArray())[0];
    const id = plannedShoppingItemId(mealDish.id, ingredient.id);
    const market = newId();
    // Checked here before the state of the server has arrived: the creation
    // gives the store the article starts in.
    await store.shopping.setChecked(
      {
        sources: [
          {
            kind: "planned",
            itemId: id,
            mealDishId: mealDish.id,
            dishIngredientId: ingredient.id,
            dishId,
            dishName: "Plat",
            date: mealDish.date,
            slot: mealDish.slot,
            checked: false,
            notUrgent: false,
          },
        ],
      },
      true,
    );
    await applyPullResponse(db, {
      rows: {
        shoppingItems: [
          {
            ...newRowDefaults(),
            id,
            kind: "planned",
            label: null,
            mealDishId: mealDish.id,
            dishIngredientId: ingredient.id,
            storeId: market,
            storeOverridden: true,
            checked: false,
            checkedAt: null,
            notUrgent: null,
            notUrgentAt: null,
            removed: null,
            removedAt: null,
            serverVersion: 4,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: 4,
      hasMore: false,
    });

    // Moved on the other device, the check still waiting to be sent.
    expect(await db.shoppingItems.get(id)).toMatchObject({
      storeId: market,
      storeOverridden: true,
      checked: true,
    });
  });

  it("keeps the store of the server under a pending check of a dish line (ticket #148)", async () => {
    const { applyPullResponse } = await import("./apply");
    const dishId = await store.dishes.save({
      name: "Plat",
      categoryIds: [],
      ingredients: [],
    });
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [
      dishId,
    ]);
    const mealDish = (await db.mealDishes.toArray())[0];
    const id = shoppingDishId(mealDish.id);
    const line = {
      sources: [
        {
          kind: "dish" as const,
          itemId: id,
          mealDishId: mealDish.id,
          dishId,
          dishName: "Plat",
          date: mealDish.date,
          slot: mealDish.slot,
          checked: false,
          notUrgent: false,
        },
      ],
    };
    const market = newId();
    const moved = (serverVersion: number) => ({
      rows: {
        shoppingDishes: [
          {
            ...newRowDefaults(),
            id,
            mealDishId: mealDish.id,
            storeId: market,
            storeOverridden: true,
            checked: false,
            checkedAt: null,
            notUrgent: null,
            notUrgentAt: null,
            removed: null,
            removedAt: null,
            serverVersion,
            createdAt: NOW,
            updatedAt: NOW,
          },
        ],
      },
      cursor: serverVersion,
      hasMore: false,
    });

    // Checked here, the creation still waiting (without `storeOverridden`,
    // as it is sent): the store of the server stays.
    await store.shopping.setChecked(line, true);
    await applyPullResponse(db, moved(4));
    expect(await db.shoppingDishes.get(id)).toMatchObject({
      storeId: market,
      storeOverridden: true,
      checked: true,
    });
  });

  it("keeps a pending deletion and a pending creation", async () => {
    const { applyPullResponse } = await import("./apply");
    const removed = newId();
    await db.dishes.add(serverDish(removed, "À supprimer", 2));
    await store.dishes.remove(removed);
    const created = await store.dishes.save({
      name: "Nouveau",
      categoryIds: [],
      ingredients: [],
    });

    await applyPullResponse(db, {
      rows: {
        dishes: [
          serverDish(removed, "Renommé ailleurs", 6),
          // Created on the other device too, with the same identifier.
          { ...serverDish(created, "Nouveau", 7), deletedAt: NOW },
        ],
      },
      cursor: 7,
      hasMore: false,
    });

    expect(await db.dishes.get(removed)).toMatchObject({
      name: "Renommé ailleurs",
      deletedAt: NOW,
    });
    expect(await db.dishes.get(created)).toMatchObject({
      name: "Nouveau",
      deletedAt: null,
      serverVersion: 7,
    });
  });

  it("takes the state of the server for a rejected mutation, and goes on", async () => {
    const dishId = newId();
    await db.dishes.add(serverDish(dishId, "Gratin", 4));
    await store.dishes.save({
      id: dishId,
      name: "Refusé",
      categoryIds: [],
      ingredients: [],
    });
    const ghost = await store.categories.create({ label: "Fantôme" });
    const kept = await store.categories.create({ label: "Gardée" });
    server.onPush = ({ mutations }) => ({
      results: [
        {
          id: mutations[0]!.id,
          status: "rejected",
          reason: "invalid_row:name",
        },
        { id: mutations[1]!.id, status: "rejected", reason: "invalid_fields" },
        { id: mutations[2]!.id, status: "applied" },
      ],
      rows: { dishes: [serverDish(dishId, "Gratin", 4)] },
      missing: [{ table: "categories", id: ghost }],
    });

    await engine.sync();

    // The refused values are gone, the row the server never had too.
    expect(await db.dishes.get(dishId)).toMatchObject({ name: "Gratin" });
    expect(await db.categories.get(ghost)).toBeUndefined();
    expect(await db.categories.get(kept)).toMatchObject({ label: "Gardée" });
    expect(await listPendingMutations(db)).toEqual([]);
    expect(engine.getState().status).toBe("synced");
  });

  it("shows a version set aside as a copy, next to the row of the server", async () => {
    const dishId = newId();
    await db.dishes.add(serverDish(dishId, "Gratin", 4));
    await store.dishes.save({
      id: dishId,
      name: "Gratin de pommes de terre",
      categoryIds: [],
      ingredients: [],
    });
    let copyId = "";
    server.onPush = ({ mutations }) => {
      copyId = conflictCopyId(mutations[0]!.id);
      return {
        results: [
          {
            id: mutations[0]!.id,
            status: "conflict",
            conflict: { kind: "edit", table: "dishes", rowId: copyId },
          },
        ],
        rows: {
          dishes: [
            serverDish(dishId, "Gratin dauphinois", 9),
            {
              ...serverDish(copyId, "Gratin de pommes de terre", 10),
              conflictOf: dishId,
              conflictKind: "edit",
              conflictBy: ALICE,
              conflictAt: NOW,
            },
          ],
        },
        missing: [],
      };
    };

    await engine.sync();

    expect(await db.dishes.get(dishId)).toMatchObject({
      name: "Gratin dauphinois",
      serverVersion: 9,
      conflictKind: null,
    });
    expect(await db.dishes.get(copyId)).toMatchObject({
      name: "Gratin de pommes de terre",
      conflictOf: dishId,
      conflictKind: "edit",
    });
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("continues a version set aside in its copy: one copy per row", async () => {
    const storeId = newId();
    const serverStore = (label: string, position: number, version: number) => ({
      ...newRowDefaults(),
      id: storeId,
      label,
      position,
      serverVersion: version,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await db.stores.add(serverStore("Marché", 1, 4));
    await store.stores.rename(storeId, "Marché couvert");

    let copyId = "";
    const results: MutationResult[][] = [];
    server.onPush = ({ mutations }) => {
      if (server.pushes.length === 1) {
        copyId = conflictCopyId(mutations[0]!.id);
        return {
          results: [
            {
              id: mutations[0]!.id,
              status: "conflict",
              conflict: { kind: "edit", table: "stores", rowId: copyId },
            },
          ],
          rows: {
            stores: [
              serverStore("Halles", 1, 9),
              {
                ...serverStore("Marché couvert", 1, 10),
                id: copyId,
                conflictOf: storeId,
                conflictKind: "edit",
                conflictBy: ALICE,
                conflictAt: NOW,
              },
            ],
          },
          missing: [],
        };
      }
      const answer = mutations.map(({ id }) => ({
        id,
        status: "applied" as const,
      }));
      results.push(answer);
      return { results: answer, rows: {}, missing: [] };
    };

    // A second modification of the same row is made while the first one is
    // on its way: the device does not know yet that it was set aside.
    const original = server.fetch.getMockImplementation()!;
    server.fetch.mockImplementationOnce(async (input, init) => {
      const response = await original(input, init);
      await write(db, (tx) => tx.update("stores", storeId, { position: 6 }));
      return response;
    });

    await engine.sync();

    // It went to the copy, on the device and in what was sent next.
    expect(await db.stores.get(storeId)).toMatchObject({
      label: "Halles",
      position: 1,
    });
    expect(await db.stores.get(copyId)).toMatchObject({
      label: "Marché couvert",
      position: 6,
    });
    expect(server.pushes[1]!.mutations).toMatchObject([
      {
        rowId: copyId,
        type: "update",
        fields: { position: 6 },
        // What the device knew when it wrote the version set aside, not the
        // version of the copy: it has not seen it (ticket #185).
        baseVersion: 4,
      },
    ]);
    expect(results).toHaveLength(1);
    expect(await listPendingMutations(db)).toEqual([]);
  });
});

describe("a row this version of the application cannot read (ticket #219)", () => {
  /** As the server would send it, with a course added by a later version. */
  const unknown = (id: string, name: string, version: number) =>
    ({ ...serverDish(id, name, version), course: "brunch" }) as unknown as Dish;

  const cursors = () =>
    server.requests
      .filter((request) => request.path === SYNC_PATHS.pull)
      .map((request) => (request.body as { cursor: number }).cursor);

  /** The server has these rows, and answers a pull like the real one. */
  function serve(...dishes: Dish[]): void {
    server.onPull = ({ cursor }) => {
      const above = dishes
        .filter((dish) => dish.serverVersion! > cursor)
        .sort((left, right) => left.serverVersion! - right.serverVersion!);
      return {
        rows: { dishes: above },
        cursor: above.at(-1)?.serverVersion ?? cursor,
        hasMore: false,
      };
    };
  }

  const report = vi.fn();

  beforeEach(() => {
    report.mockReset();
    attachMonitor({ identify: () => {}, forget: () => {}, report });
  });

  afterEach(() => {
    attachMonitor({ identify: () => {}, forget: () => {} });
  });

  it("does not hold back the others, nor the pulls that follow", async () => {
    const [first, bad, last] = [newId(), newId(), newId()];
    serve(
      serverDish(first, "Soupe", 1),
      unknown(bad, "Gratin", 2),
      serverDish(last, "Tarte", 3),
    );

    await engine.sync();
    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "synced",
      failure: null,
    });
    expect((await db.dishes.toArray()).map(({ id }) => id).sort()).toEqual(
      [first, last].sort(),
    );
    expect(cursors()).toEqual([0, 3]);
    expect(await readUnreadableRows(db)).toEqual([
      { table: "dishes", id: bad, version: 2, column: "course" },
    ]);
  });

  it("leaves the last version read in place, and what is written on it says so", async () => {
    const id = newId();
    serve(serverDish(id, "Gratin", 1));
    await engine.sync();
    serve(unknown(id, "Gratin dauphinois", 5));
    await engine.sync();
    expect(await db.dishes.get(id)).toMatchObject({
      name: "Gratin",
      serverVersion: 1,
    });

    await store.dishes.change(id, { name: "Gratin de courge" });
    await engine.sync();

    // The server sees a change made without knowing version 5.
    expect(server.pushes.at(-1)!.mutations).toMatchObject([
      { rowId: id, baseVersion: 1, fields: { name: "Gratin de courge" } },
    ]);
  });

  it("in the answer to a push, does not send the queue again", async () => {
    const id = await store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: [],
    });
    server.onPush = ({ mutations }) => ({
      results: mutations.map((mutation) => ({
        id: mutation.id,
        status: "applied",
      })),
      rows: { dishes: [unknown(id, "Gratin", 4)] },
      missing: [],
    });

    await engine.sync();
    await engine.sync();

    expect(server.pushes).toHaveLength(1);
    expect(await listPendingMutations(db)).toEqual([]);
    expect(engine.getState().status).toBe("synced");
    expect(await db.dishes.get(id)).toMatchObject({ name: "Gratin" });
    expect(await readUnreadableRows(db)).toMatchObject([{ id, version: 4 }]);
  });

  it("is stored as soon as the server sends one that can be read", async () => {
    const id = newId();
    serve(unknown(id, "Gratin", 2));
    await engine.sync();
    serve(serverDish(id, "Gratin", 6));
    await engine.sync();

    expect(await db.dishes.get(id)).toMatchObject({ serverVersion: 6 });
    expect(await readUnreadableRows(db)).toEqual([]);
  });

  it("is forgotten when the server does not have it any more", async () => {
    const id = newId();
    serve(unknown(id, "Gratin", 2));
    await engine.sync();
    await store.dishes.save({
      name: "Soupe",
      categoryIds: [],
      ingredients: [],
    });
    server.onPush = ({ mutations }) => ({
      results: mutations.map((mutation) => ({
        id: mutation.id,
        status: "applied",
      })),
      rows: {},
      missing: [{ table: "dishes", id }],
    });
    await engine.sync();

    expect(await readUnreadableRows(db)).toEqual([]);
  });

  it("is asked for again at the next launch, once, from the oldest", async () => {
    const [first, second] = [newId(), newId()];
    serve(
      serverDish(newId(), "Soupe", 1),
      unknown(first, "Gratin", 5),
      unknown(second, "Tarte", 7),
      serverDish(newId(), "Riz", 9),
    );
    await engine.sync();

    // The same version of the application: still not read, and not asked for
    // again before the next launch.
    engine = createEngine();
    await engine.sync();
    await engine.sync();
    await engine.sync();
    expect(cursors()).toEqual([0, 4, 9, 9]);
    expect(await readUnreadableRows(db)).toHaveLength(2);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();

    // A later version reads them, without a change on the server.
    serve(serverDish(first, "Gratin", 5), serverDish(second, "Tarte", 7));
    engine = createEngine();
    await engine.sync();
    expect(cursors().at(-1)).toBe(4);
    expect(await db.dishes.count()).toBe(4);
    expect(await readUnreadableRows(db)).toEqual([]);
    expect(await readCursor(db)).toBe(9);
  });

  it("is asked for again even if the first sync of the launch fails", async () => {
    serve(unknown(newId(), "Gratin", 5), serverDish(newId(), "Riz", 9));
    await engine.sync();
    const answer = server.onPull;

    engine = createEngine();
    server.onPull = () => refusal(503, "unavailable");
    await engine.sync();
    server.onPull = answer;
    await engine.sync();
    await engine.sync();

    expect(cursors()).toEqual([0, 4, 4, 9]);
  });

  it("is reported once per version, by its table, its column and its version", async () => {
    const id = newId();
    serve(unknown(id, "Gratin", 5));
    await engine.sync();
    engine = createEngine();
    await engine.sync();
    expect(report.mock.calls).toEqual([
      [
        {
          message: "Sync: unreadable row, dishes.course",
          tags: { row_version: 5 },
        },
      ],
    ]);

    serve(unknown(id, "Gratin", 8));
    await engine.sync();
    expect(report).toHaveBeenCalledTimes(2);
  });

  it("without an identifier nor a version, does not hold back the others either", async () => {
    const id = newId();
    server.onPull = ({ cursor }) => ({
      rows: { dishes: [null, {}, serverDish(id, "Soupe", 3)] as never },
      cursor: Math.max(cursor, 3),
      hasMore: false,
    });

    await engine.sync();
    await engine.sync();

    expect(engine.getState().status).toBe("synced");
    expect(await db.dishes.count()).toBe(1);
    expect(await readUnreadableRows(db)).toMatchObject([
      { table: "dishes", id: "", version: 1 },
    ]);

    // Put right on the server, it is not noted for ever.
    server.onPull = ({ cursor }) => ({
      rows: {},
      cursor: Math.max(cursor, 3),
      hasMore: false,
    });
    engine = createEngine();
    await engine.sync();
    expect(cursors().at(-1)).toBe(0);
    expect(await readUnreadableRows(db)).toEqual([]);
  });

  it("is neither noted nor reported on a device locked meanwhile, and signing out forgets it", async () => {
    serve(unknown(newId(), "Gratin", 5));
    await engine.sync();
    expect(await readUnreadableRows(db)).toHaveLength(1);
    await purgeDevice(db, { revocationPending: false });
    expect(await readUnreadableRows(db)).toEqual([]);

    await storeAccount(db, TEST_ACCOUNT);
    report.mockReset();
    server.onPull = async () => {
      await purgeDevice(db, { revocationPending: false });
      return {
        rows: { dishes: [unknown(newId(), "Tarte", 6)] },
        cursor: 6,
        hasMore: false,
      };
    };
    await engine.sync();
    expect(engine.getState().status).toBe("locked");
    expect(await readUnreadableRows(db)).toEqual([]);
    expect(report).not.toHaveBeenCalled();
  });
});

describe("when a sync cannot be done", () => {
  async function withOnePendingChange(): Promise<void> {
    await store.categories.create({ label: "En attente" });
  }

  it("is offline without asking when the device has no network", async () => {
    await withOnePendingChange();
    online = false;

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "offline",
      failure: null,
    });
    expect(server.fetch).not.toHaveBeenCalled();
    expect(await listPendingMutations(db)).toHaveLength(1);
  });

  it("is offline when the server cannot be reached", async () => {
    await withOnePendingChange();
    server.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));

    await engine.sync();

    expect(engine.getState().status).toBe("offline");
    expect(await listPendingMutations(db)).toHaveLength(1);
  });

  it("locks the device when the server refuses the session, and keeps the queue", async () => {
    await withOnePendingChange();
    server.onPush = () => refusal(401, "unauthenticated");
    const [pending] = await listPendingMutations(db);

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "locked",
      failure: null,
      lastSyncedAt: null,
    });
    expect(await readDeviceLock(db)).toBe("sessionRefused");
    expect(await listPendingMutations(db)).toEqual([pending]);
    // Nothing is asked after a refusal, nor while the device is locked.
    expect(server.pulls).toBe(0);
    await engine.sync();
    expect(server.pushes).toHaveLength(1);

    // Once signed in again, the same queue leaves, from where it stopped.
    await storeAccount(db, TEST_ACCOUNT, new Date(NOW));
    server.onPush = ({ mutations }) => ({
      results: mutations.map(({ id }) => ({ id, status: "applied" })),
      rows: {},
      missing: [],
    });
    await engine.sync();

    expect(server.pushes[1]!.mutations.map(({ id }) => id)).toEqual([
      pending!.id,
    ]);
    expect(engine.getState().status).toBe("synced");
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("locks the device on a refused pull too", async () => {
    server.onPull = () => refusal(401, "unauthenticated");

    await engine.sync();

    expect(engine.getState().status).toBe("locked");
    expect(await readDeviceLock(db)).toBe("sessionRefused");
  });

  it.each([
    [
      "a 401 of something else on the way",
      () => new Response("<html>Portail Wi-Fi</html>", { status: 401 }),
    ],
    [
      "a 401 with another error",
      () => Response.json({ error: "who knows" }, { status: 401 }),
    ],
    ["a 503", () => refusal(503, "unavailable")],
    ["an answer that is not JSON", () => new Response("", { status: 502 })],
  ])(
    "never locks the device on %s: it is a failure, the device stays usable",
    async (_name, answer) => {
      await withOnePendingChange();
      server.onPush = answer;

      await engine.sync();

      expect(engine.getState()).toMatchObject({
        status: "error",
        failure: "server",
      });
      expect(await readDeviceLock(db)).toBe("open");
      await expect(
        store.categories.create({ label: "En magasin" }),
      ).resolves.toBeDefined();
      expect(await listPendingMutations(db)).toHaveLength(2);
    },
  );

  it("never locks the device offline, nor when the request fails", async () => {
    await withOnePendingChange();
    online = false;
    await engine.sync();
    expect(engine.getState().status).toBe("offline");

    online = true;
    server.fetch.mockRejectedValueOnce(new TypeError("Failed to fetch"));
    await engine.sync();

    expect(engine.getState().status).toBe("offline");
    expect(await readDeviceLock(db)).toBe("open");
    expect(await listPendingMutations(db)).toHaveLength(1);
  });

  describe("a device disconnected from another one (ticket #220)", () => {
    const wipe = (value: unknown, error = "unauthenticated", status = 401) =>
      Response.json({ error, wipe: value }, { status });

    it.each(["push", "pull"] as const)(
      "is emptied when a %s says so, and remembers how many changes are lost",
      async (step) => {
        await storeAccount(db, TEST_ACCOUNT, new Date(NOW));
        if (step === "push") await withOnePendingChange();
        server[step === "push" ? "onPush" : "onPull"] = () => wipe(true);

        await engine.sync();

        expect(engine.getState().status).toBe("locked");
        expect(await readDeviceLock(db)).toBe("signedOut");
        expect(await readSignedOut(db)).toEqual({
          revocationPending: true,
          lostChanges: step === "push" ? 1 : 0,
        });
        expect(await listPendingMutations(db)).toEqual([]);
        expect(await readAccount(db)).toBeNull();
        const asked = server.requests.length;
        await engine.sync();
        expect(server.requests).toHaveLength(asked);
      },
    );

    it.each([
      ["true as a text", () => wipe("true"), "sessionRefused"],
      ["1", () => wipe(1), "sessionRefused"],
      ["false", () => wipe(false), "sessionRefused"],
      ["null", () => wipe(null), "sessionRefused"],
      ["an object", () => wipe({}), "sessionRefused"],
      ["true with another error", () => wipe(true, "who knows"), "open"],
      ["true with an empty error", () => wipe(true, ""), "open"],
      ["true in a 503", () => wipe(true, "unavailable", 503), "open"],
      ["true in a 403", () => wipe(true, "unauthenticated", 403), "open"],
      [
        "true in a page",
        () =>
          new Response('<p>{"error":"unauthenticated","wipe":true}</p>', {
            status: 401,
          }),
        "open",
      ],
    ])(
      "is not emptied when the answer says %s",
      async (_name, answer, lock) => {
        await withOnePendingChange();
        const pending = await listPendingMutations(db);
        server.onPush = answer;

        await engine.sync();

        expect(await readDeviceLock(db)).toBe(lock);
        expect(await listPendingMutations(db)).toEqual(pending);
        expect(await readAccount(db)).not.toBeNull();
      },
    );

    it("is not emptied by a late answer, once signed in again", async () => {
      await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-20T09:00:00Z"));
      await withOnePendingChange();
      const pending = await listPendingMutations(db);
      server.onPush = async () => {
        await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-20T09:30:00Z"));
        return wipe(true);
      };

      await engine.sync();

      expect(await readDeviceLock(db)).toBe("open");
      expect(await listPendingMutations(db)).toEqual(pending);
    });

    it("is not emptied when it locked meanwhile: what waits is kept", async () => {
      await storeAccount(db, TEST_ACCOUNT, new Date(NOW));
      await withOnePendingChange();
      server.onPush = async () => {
        await markSessionRefused(db, new Date(NOW).toISOString());
        return wipe(true);
      };

      await engine.sync();

      expect(engine.getState().status).toBe("locked");
      expect(await readDeviceLock(db)).toBe("sessionRefused");
      expect(await listPendingMutations(db)).toHaveLength(1);
    });
  });

  it("does not lock the device again for a refusal of the previous sign-in", async () => {
    await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-20T09:00:00Z"));
    server.onPull = async () => {
      // Signed in again in another tab while the old cookie was refused.
      await storeAccount(db, TEST_ACCOUNT, new Date("2026-12-20T09:30:00Z"));
      return refusal(401, "unauthenticated");
    };

    await engine.sync();

    expect(await readDeviceLock(db)).toBe("open");
    expect(engine.getState().status).not.toBe("locked");
  });

  it("says that the application is too old, without losing the queue", async () => {
    await withOnePendingChange();
    server.onPush = () => refusal(426, "client_too_old");
    const pending = await listPendingMutations(db);

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "error",
      failure: "outdated",
    });
    expect(await listPendingMutations(db)).toEqual(pending);
  });

  it.each([
    ["an error of the server", () => refusal(500, "unavailable")],
    ["a refused origin", () => refusal(403, "forbidden_origin")],
    ["a refused type of body", () => refusal(415, "invalid_request")],
    [
      "an answer that is not JSON",
      () => new Response("<html>", { status: 502 }),
    ],
  ])("is in error on %s, and keeps the queue", async (_name, answer) => {
    await withOnePendingChange();
    server.onPush = answer;

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "error",
      failure: "server",
    });
    expect(await listPendingMutations(db)).toHaveLength(1);
  });

  it("stores nothing from an answer it cannot read", async () => {
    await withOnePendingChange();
    server.onPull = () =>
      ({
        rows: { dishes: [serverDish(newId(), "Soupe", 12)] },
        cursor: "12",
        hasMore: false,
      }) as never;

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "error",
      failure: "server",
    });
    expect(await db.dishes.count()).toBe(0);
    expect(await readCursor(db)).toBe(0);
  });

  it("stops instead of asking forever a server that processes nothing", async () => {
    await withOnePendingChange();
    server.onPush = () => ({ results: [], rows: {}, missing: [] });

    await engine.sync();

    expect(server.pushes).toHaveLength(1);
    expect(engine.getState()).toMatchObject({
      status: "error",
      failure: "server",
    });
    expect(await listPendingMutations(db)).toHaveLength(1);
  });

  /** Changes waiting, each a gesture of its own; gives their order. */
  async function withPendingChanges(count: number): Promise<string[]> {
    for (let index = 0; index < count; index += 1) {
      await store.categories.create({ label: `Catégorie ${index}` });
    }
    return (await listPendingMutations(db)).map(({ id }) => id);
  }

  const sizes = () => server.pushes.map(({ mutations }) => mutations.length);

  it.each([
    [413, "too_large"],
    [500, "unavailable"],
    [504, "FUNCTION_INVOCATION_TIMEOUT"],
  ])(
    "sends less at once after a %i, so that the queue always ends up leaving",
    async (status, error) => {
      const queued = await withPendingChanges(20);
      const process = server.onPush;
      const applied: string[] = [];
      // A server that never manages more than three at once.
      server.onPush = (body) => {
        if (body.mutations.length > 3) return refusal(status, error);
        applied.push(...body.mutations.map(({ id }) => id));
        return process(body);
      };

      let syncs = 0;
      while ((await listPendingMutations(db)).length > 0 && syncs < 50) {
        await engine.sync();
        syncs += 1;
      }

      expect(sizes().slice(0, 4)).toEqual([20, 10, 5, 2]);
      expect(await listPendingMutations(db)).toEqual([]);
      // Nothing lost, nothing sent twice once applied, and still in order.
      expect(applied).toEqual(queued);
      expect(syncs).toBeLessThan(15);
    },
  );

  describe("with the move of a meal in the queue (ticket #180)", () => {
    const from = { date: "2026-12-21", slot: "dinner" } as const;
    const to = { date: "2026-12-22", slot: "dinner" } as const;
    const pushed = () =>
      server.pushes.map(({ mutations }) => mutations.map(({ id }) => id));

    /** Three dishes moved, between other gestures; gives what is queued. */
    async function withMove(options: { before: boolean }) {
      // Each gesture at its own time, as on a device: it is what tells them
      // apart in the queue.
      let time = Date.parse(NOW);
      store = createLocalStore(db, { now: () => new Date(time) });
      const dishes = [];
      for (const name of ["Gratin", "Salade", "Soupe"]) {
        dishes.push(
          await store.dishes.save({ name, categoryIds: [], ingredients: [] }),
        );
      }
      await store.meals.addDishes(from, dishes);
      await engine.sync();
      server.requests.length = 0;

      if (options.before) await store.categories.create({ label: "Avant" });
      const before = (await listPendingMutations(db)).map(({ id }) => id);
      time += 60_000;
      await store.meals.move(from, to);
      const move = (await listPendingMutations(db))
        .map(({ id }) => id)
        .slice(before.length);
      time += 60_000;
      await store.categories.create({ label: "Après" });
      const after = (await listPendingMutations(db))
        .map(({ id }) => id)
        .slice(before.length + move.length);
      expect(move.length).toBeGreaterThan(4);
      return { before, move, after };
    }

    it("sends it whole, however little it sends at once after failures", async () => {
      const { move, after } = await withMove({ before: false });
      const process = server.onPush;
      server.onPush = () => refusal(500, "unavailable");
      for (let count = 0; count < 5; count += 1) await engine.sync();
      server.onPush = process;

      await engine.sync();

      expect(pushed()).toEqual([
        [...move, ...after],
        // One mutation at once by now, and still the whole move.
        ...Array.from({ length: 5 }, () => move),
        after,
      ]);
      expect(await listPendingMutations(db)).toEqual([]);
    });

    it("sends what comes before it apart, then the whole move", async () => {
      const { before, move, after } = await withMove({ before: true });
      const process = server.onPush;
      server.onPush = () => refusal(500, "unavailable");
      await engine.sync();
      await engine.sync();
      server.onPush = process;

      await engine.sync();

      expect(pushed()).toEqual([
        [...before, ...move, ...after],
        before,
        before,
        move,
        after,
      ]);
    });
  });

  it("sends as much as before once the server is well again", async () => {
    await withPendingChanges(20);
    const process = server.onPush;
    let failures = 2;
    server.onPush = (body) => {
      failures -= 1;
      return failures >= 0 ? refusal(500, "unavailable") : process(body);
    };

    await engine.sync();
    await engine.sync();
    await engine.sync();

    expect(sizes()).toEqual([20, 10, 5, 10, 5]);
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("does not send less after a failure that says nothing of the size", async () => {
    await withPendingChanges(8);
    for (const answer of [
      () => refusal(503, "unavailable"),
      () => refusal(429, "too_many_requests"),
      () => {
        throw new TypeError("Failed to fetch");
      },
    ]) {
      server.onPush = answer;
      await engine.sync();
    }

    expect(sizes()).toEqual([8, 8, 8]);
    expect(await listPendingMutations(db)).toHaveLength(8);
  });

  it("recovers at the next sync", async () => {
    online = false;
    await engine.sync();
    online = true;
    const statuses = recordStatuses();

    await engine.sync();

    expect(statuses).toEqual(["syncing", "synced"]);
  });
});

describe("a server that does not answer (ticket #322)", () => {
  /** Never answers, until the test does it. */
  const silence = <Answer>() => {
    let answer!: (value: Answer | Response) => void;
    const promise = new Promise<Answer | Response>((resolve) => {
      answer = resolve;
    });
    return { promise, answer };
  };
  const signals = () =>
    server.fetch.mock.calls.map(([, init]) => init!.signal!.aborted);
  /** Leaves what is late the time to do harm. */
  const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

  it("has thirty seconds, for a push as for a pull", async () => {
    expect(SYNC_REQUEST_TIMEOUT).toBe(30_000);
    const timers = vi.spyOn(globalThis, "setTimeout");
    await store.categories.create({ label: "En attente" });

    await engine.sync();

    expect(
      timers.mock.calls.filter(([, delay]) => delay === SYNC_REQUEST_TIMEOUT),
    ).toHaveLength(server.requests.length);
    expect(server.requests).toHaveLength(2);
    expect(signals()).toEqual([false, false]);
  });

  it("is given up on: nothing is lost nor locked, and the next sync sends the same", async () => {
    engine = createEngine({ requestTimeout: 40 });
    await store.categories.create({ label: "En attente" });
    const queue = await listPendingMutations(db);
    const accept = server.onPush;
    server.onPush = () => silence<PushResponse>().promise;

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "offline",
      failure: null,
    });
    expect(signals()).toEqual([true]);
    expect(await listPendingMutations(db)).toEqual(queue);
    expect(await readDeviceLock(db)).toBe("open");

    server.onPush = accept;
    await engine.sync();

    expect(engine.getState().status).toBe("synced");
    expect(server.pushes).toHaveLength(2);
    expect(server.pushes[1]).toEqual(server.pushes[0]);
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("is given up on when it stops in the middle of its answer", async () => {
    engine = createEngine({ requestTimeout: 40 });
    server.onPull = () =>
      new Response(
        new ReadableStream({
          start: (stream) => stream.enqueue(new TextEncoder().encode("{")),
        }),
      );

    await engine.sync();

    expect(engine.getState()).toMatchObject({
      status: "offline",
      failure: null,
    });
  });

  it("changes nothing by answering a pull too late", async () => {
    engine = createEngine({ requestTimeout: 40 });
    const late = silence<PullResponse>();
    server.onPull = () => late.promise;
    await engine.sync();

    const dish = serverDish(newId(), "Arrivé trop tard", 12);
    late.answer({ rows: { dishes: [dish] }, cursor: 12, hasMore: false });
    await settle();

    expect(await db.dishes.get(dish.id)).toBeUndefined();
    expect(await readCursor(db)).toBe(0);
    expect(engine.getState().status).toBe("offline");
  });

  it("changes nothing by answering a push too late: what it held is sent again", async () => {
    engine = createEngine({ requestTimeout: 40 });
    await store.categories.create({ label: "En attente" });
    const queue = await listPendingMutations(db);
    const late = silence<PushResponse>();
    server.onPush = () => late.promise;
    await engine.sync();

    late.answer({
      results: queue.map(({ id }) => ({ id, status: "applied" })),
      rows: {},
      missing: queue.map(({ table, rowId }) => ({ table, id: rowId })),
    });
    await settle();

    expect(await listPendingMutations(db)).toEqual(queue);
    expect(await db.categories.get(queue[0]!.rowId)).toBeDefined();
  });

  it.each([{ wipe: undefined }, { wipe: true }])(
    "neither locks nor empties the device by refusing the session too late ($wipe)",
    async ({ wipe }) => {
      engine = createEngine({ requestTimeout: 40 });
      await store.categories.create({ label: "En attente" });
      const late = silence<PushResponse>();
      server.onPush = () => late.promise;
      await engine.sync();

      late.answer(
        Response.json({ error: "unauthenticated", wipe }, { status: 401 }),
      );
      await settle();

      expect(await readDeviceLock(db)).toBe("open");
      expect(await listPendingMutations(db)).toHaveLength(1);
      expect(engine.getState().status).toBe("offline");
    },
  );

  // Sent again whole, a push too large for the network would never arrive.
  it("is sent less at once, then as much as before", async () => {
    engine = createEngine({ requestTimeout: 40 });
    for (let index = 0; index < 8; index += 1) {
      await store.categories.create({ label: `En attente ${index}` });
    }
    const accept = server.onPush;
    server.onPush = (body) =>
      body.mutations.length > 2
        ? silence<PushResponse>().promise
        : accept(body);
    await engine.sync();
    await engine.sync();
    server.onPush = accept;
    await engine.sync();

    expect(server.pushes.map(({ mutations }) => mutations.length)).toEqual([
      8, 4, 2, 4, 2,
    ]);
    expect(await listPendingMutations(db)).toEqual([]);
  });

  describe("while the phone had put the application to sleep", () => {
    function setVisibility(state: "visible" | "hidden"): void {
      vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    }
    /** The clock goes on while the timers of the page stand still. */
    function sleep(ms: number): void {
      const wakeUp = Date.now() + ms;
      vi.spyOn(Date, "now").mockReturnValue(wakeUp);
    }

    async function asleepDuringAPull(ms: number) {
      const accept = server.onPull;
      const late = silence<PullResponse>();
      server.onPull = () => late.promise;
      stop = engine.start();
      await vi.waitFor(() => expect(server.pulls).toBe(1));
      setVisibility("hidden");
      sleep(ms);
      server.onPull = accept;
      setVisibility("visible");
      return late;
    }

    it("is given up on at once if it is older than the limit, and asked again", async () => {
      await asleepDuringAPull(SYNC_REQUEST_TIMEOUT);

      await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
      expect(signals()).toEqual([true, false]);
    });

    it("keeps the time it has left otherwise", async () => {
      const late = await asleepDuringAPull(SYNC_REQUEST_TIMEOUT - 1000);
      await settle();

      expect(engine.getState().status).toBe("syncing");
      expect(signals()).toEqual([false]);

      late.answer({ rows: {}, cursor: 7, hasMore: false });
      await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
      expect(await readCursor(db)).toBe(7);
    });
  });
});

describe("on a locked device", () => {
  it("asks nothing of the server, whatever the session cookie", async () => {
    await purgeDevice(db, { revocationPending: true });

    await engine.sync();

    expect(server.requests).toEqual([]);
    expect(engine.getState().status).toBe("locked");
  });

  it("asks nothing of the server before the first sign-in", async () => {
    const fresh = createTestDb({ signedIn: false });
    try {
      const locked = createEngine({ db: fresh });
      await locked.sync();
      expect(server.requests).toEqual([]);
      expect(locked.getState().status).toBe("locked");
    } finally {
      await fresh.delete();
    }
  });

  it("drops the answer of a pull that was on its way", async () => {
    server.onPull = ({ cursor }) => {
      // Signed out in another tab while the server answers.
      void purgeDevice(db, { revocationPending: false });
      return {
        rows: { dishes: [serverDish(newId(), "Gratin", 3)] },
        cursor: Math.max(cursor, 3),
        hasMore: false,
      };
    };

    await engine.sync();

    expect(engine.getState().status).toBe("locked");
    expect(await db.dishes.count()).toBe(0);
    expect(await readCursor(db)).toBe(0);
  });
});

describe("what the indicator shows", () => {
  it("goes through syncing, then synced", async () => {
    await engine.sync();
    await store.categories.create({ label: "À envoyer" });
    const statuses = recordStatuses();

    await engine.sync();

    expect(statuses).toEqual(["syncing", "synced"]);
  });

  it("stays quiet when a check finds nothing to send from an up-to-date state", async () => {
    await engine.sync();
    const statuses = recordStatuses();

    await engine.sync();
    await engine.sync();

    expect(statuses).toEqual([]);
    expect(server.pulls).toBe(3);
  });

  it("runs one sync at a time, and one more for what was asked meanwhile", async () => {
    await Promise.all([engine.sync(), engine.sync(), engine.sync()]);

    expect(server.pulls).toBe(2);
  });
});

describe("what triggers a sync", () => {
  const pulls = () => server.pulls;

  function setVisibility(state: "visible" | "hidden"): void {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    document.dispatchEvent(new Event("visibilitychange"));
  }

  it("the launch of the application", async () => {
    stop = engine.start();

    await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
    expect(pulls()).toBe(1);
  });

  it("the network coming back", async () => {
    online = false;
    stop = engine.start();
    await vi.waitFor(() => expect(engine.getState().status).toBe("offline"));

    online = true;
    window.dispatchEvent(new Event("online"));

    await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
  });

  it("shows offline as soon as the network goes away", async () => {
    stop = engine.start();
    await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));

    window.dispatchEvent(new Event("offline"));

    expect(engine.getState().status).toBe("offline");
  });

  it("the application coming back to the foreground", async () => {
    stop = engine.start();
    await vi.waitFor(() => expect(pulls()).toBe(1));

    setVisibility("hidden");
    await engine.sync();
    const before = pulls();
    setVisibility("visible");

    await vi.waitFor(() => expect(pulls()).toBe(before + 1));
  });

  it("every write, a burst of writes being sent together", async () => {
    stop = engine.start();
    await vi.waitFor(() => expect(pulls()).toBe(1));

    await store.categories.create({ label: "Un" });
    await store.categories.create({ label: "Deux" });

    await vi.waitFor(async () =>
      expect(await listPendingMutations(db)).toEqual([]),
    );
    expect(server.pushes).toHaveLength(1);
    expect(server.pushes[0]!.mutations).toHaveLength(2);
  });

  it("regular checks while the screen is visible, and none while it is not", async () => {
    engine = createEngine({ pollInterval: 15 });
    stop = engine.start();

    await vi.waitFor(() => expect(pulls()).toBeGreaterThanOrEqual(3));

    setVisibility("hidden");
    await engine.sync();
    const whenHidden = pulls();
    await new Promise((resolve) => setTimeout(resolve, 80));
    expect(pulls()).toBe(whenHidden);

    setVisibility("visible");
    await vi.waitFor(() =>
      expect(pulls()).toBeGreaterThanOrEqual(whenHidden + 2),
    );
  });

  it("sends what waited as soon as another tab signs in again", async () => {
    await store.categories.create({ label: "En attente" });
    server.onPush = () => refusal(401, "unauthenticated");
    engine = createEngine({ pollInterval: 60_000 });
    stop = engine.start();
    await vi.waitFor(() => expect(engine.getState().status).toBe("locked"));
    server.onPush = ({ mutations }) => ({
      results: mutations.map(({ id }) => ({ id, status: "applied" })),
      rows: {},
      missing: [],
    });

    await storeAccount(db, TEST_ACCOUNT, new Date(NOW));

    await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
    expect(await listPendingMutations(db)).toEqual([]);
  });

  it("no regular check while the device is locked", async () => {
    server.onPull = () => refusal(401, "unauthenticated");
    engine = createEngine({ pollInterval: 15 });
    stop = engine.start();
    await vi.waitFor(() => expect(engine.getState().status).toBe("locked"));

    const asked = pulls();
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(pulls()).toBe(asked);
  });

  describe("a server that asks to wait (ticket #253)", () => {
    const wait = (retryAfter: number, error = "too_many_requests") =>
      Response.json({ error, retryAfter }, { status: 429 });
    const delays = (spy: { mock: { calls: unknown[][] } }) =>
      spy.mock.calls.map(([, delay]) => Number(delay));

    it("is asked again by itself each time it said to, and the queue leaves whole", async () => {
      for (const label of ["Un", "Deux", "Trois"]) {
        await store.categories.create({ label });
      }
      const queued = (await listPendingMutations(db)).map(({ id }) => id);
      const accept = server.onPush;
      const waiting: unknown[] = [];
      stop = engine.start();
      server.onPush = (body) => {
        if (server.pushes.length > 3) return accept(body);
        waiting.push(engine.getState().status);
        return wait(1);
      };

      await vi.waitFor(
        () => expect(engine.getState().status).toBe("synced"),
        6000,
      );

      // Never locked, and the same queue each time.
      expect(waiting).toEqual(["syncing", "syncing", "syncing"]);
      expect(
        server.pushes.map(({ mutations }) => mutations.map(({ id }) => id)),
      ).toEqual([queued, queued, queued, queued]);
      expect(await listPendingMutations(db)).toEqual([]);
    }, 10_000);

    it("is not asked again while the screen is not visible, then is as soon as it is", async () => {
      await store.categories.create({ label: "En attente" });
      const accept = server.onPush;
      server.onPush = () => wait(1);
      stop = engine.start();
      await vi.waitFor(() => expect(engine.getState().status).toBe("error"));

      // Hidden before the delay is over: it is dropped.
      setVisibility("hidden");
      const asked = server.pushes.length;
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(server.pushes).toHaveLength(asked);

      // A write still syncs, and the refusal it meets starts no new delay.
      await store.categories.create({ label: "Page cachée" });
      await vi.waitFor(() => expect(server.pushes).toHaveLength(asked + 1));
      await new Promise((resolve) => setTimeout(resolve, 1200));
      expect(server.pushes).toHaveLength(asked + 1);

      server.onPush = accept;
      setVisibility("visible");
      await vi.waitFor(() => expect(engine.getState().status).toBe("synced"));
      expect(await listPendingMutations(db)).toEqual([]);
    }, 10_000);

    it("never has the device wait for more than a minute", async () => {
      const timers = vi.spyOn(globalThis, "setTimeout");
      server.onPull = () => wait(86_400);
      stop = engine.start();
      await vi.waitFor(() => expect(engine.getState().status).toBe("error"));

      expect(delays(timers)).toContain(60_000);
      expect(delays(timers)).not.toContain(86_400_000);
    });

    it("is not asked again for the 429 of anything else, nor once stopped", async () => {
      const timers = vi.spyOn(globalThis, "setTimeout");
      server.onPull = () => wait(7, "challenge");
      stop = engine.start();
      await vi.waitFor(() => expect(engine.getState().status).toBe("error"));

      stop();
      server.onPull = () => wait(7);
      await engine.sync();

      expect(engine.getState().status).toBe("error");
      expect(delays(timers)).not.toContain(7000);
    });
  });

  it("nothing anymore once stopped", async () => {
    engine = createEngine({ pollInterval: 15 });
    stop = engine.start();
    await vi.waitFor(() => expect(pulls()).toBeGreaterThanOrEqual(1));

    stop();
    await engine.sync();
    const asked = pulls();
    window.dispatchEvent(new Event("online"));
    await store.categories.create({ label: "Après l'arrêt" });
    await new Promise((resolve) => setTimeout(resolve, 80));

    expect(pulls()).toBe(asked);
    expect(await listPendingMutations(db)).toHaveLength(1);
  });
});

/**
 * Two devices and the server, end to end: the local database and the store
 * the screens use, the sync engine, the two routes, and a real Postgres.
 * Only the network is replaced: requests go straight to the route handlers.
 */
import "fake-indexeddb/auto";

import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import {
  prepareReusableDatabase,
  type ReusableTestDatabase,
  type TestDatabase,
} from "@/db/testing";
import { countConflicts, listConflicts } from "@/lib/local-db/conflicts";
import type { LocalDb } from "@/lib/local-db/db";
import { addInitialCategories } from "@/lib/local-db/init";
import {
  REREAD_FROM,
  readCursor,
  readDeviceId,
  readUnreadableRows,
} from "@/lib/local-db/meta";
import {
  countPendingMutations,
  listPendingMutations,
} from "@/lib/local-db/mutations";
import {
  readSnapshot,
  selectCategories,
  selectDish,
  selectDishes,
  selectMeals,
  selectRegularItems,
  selectShoppingList,
  selectStores,
  type DishView,
  type Snapshot,
} from "@/lib/local-db/queries";
import { resolveConflict, type ResolutionChoice } from "@/lib/local-db/resolve";
import {
  createLocalStore,
  type DishInput,
  type LocalStore,
  type MealRef,
  type Opened,
} from "@/lib/local-db/store";
import { createTestDb, mergeDish, readDataset } from "@/lib/local-db/testing";
import { write } from "@/lib/local-db/write";
import {
  mealDishId,
  mealRemarkId,
  newId,
  plannedShoppingItemId,
} from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";
import { isNotUrgent, isRemoved } from "@/lib/model/shopping-list";
import { TABLES, TABLE_NAMES } from "@/lib/model/tables";
import type { Session } from "@/server/auth/session";
import { createSyncRoutes } from "@/server/sync/http";
import { browserRequest, readRow } from "@/server/sync/testing";

import { createSyncEngine, type SyncEngine } from "./engine";
import { SYNC_PATHS, type PushResponse } from "./protocol";

// Signing in is tested with the auth routes: here each device is given the
// session of its member directly.

const ALICE: Session = {
  userId: "a11ce000-0000-4000-8000-000000000001",
  displayName: "Alice",
};
const BOB: Session = {
  userId: "b0b00000-0000-4000-8000-000000000002",
  displayName: "Bob",
};

const WEEK = "2026-12-21";
const DINNER = { date: WEEK, slot: "dinner" } as const;

let prepared: ReusableTestDatabase;
let database: TestDatabase;

class Device {
  readonly db: LocalDb = createTestDb();
  /**
   * Clock of the device: tests move it between gestures. In the past: the
   * server brings a time in the future back to its own.
   */
  time = "2026-12-18T10:00:00.000Z";
  readonly store: LocalStore = createLocalStore(this.db, {
    now: () => new Date(this.time),
  });
  readonly engine: SyncEngine;
  /** How many pushes still reach the server before the network goes. */
  pushesBeforeFailure: number | null = null;
  /** How many of its mutations the server told it were refused. */
  refused = 0;
  /** The pushes arrive, the pulls do not. */
  pullsFail = false;
  /**
   * Runs once the server has processed the next push, before the device has
   * its answer; the answer is lost if it throws.
   */
  beforePushAnswer: (() => Promise<void>) | null = null;
  /** The same for the next pull. */
  beforePullAnswer: (() => Promise<void>) | null = null;
  /** Takes the next push instead of the server, which may still get it. */
  private holdPush: {
    take: (deliver: () => Promise<Response>) => void;
    answer: Response | null;
  } | null = null;

  constructor(readonly session: Session) {
    const routes = createSyncRoutes(
      async () => ({ client: database.client, release: () => {} }),
      async () => session,
    );
    this.engine = createSyncEngine({
      db: this.db,
      fetch: async (input, init) => {
        const path = String(input);
        if (path === SYNC_PATHS.push && this.pushesBeforeFailure !== null) {
          if (this.pushesBeforeFailure === 0) {
            throw new TypeError("Failed to fetch");
          }
          this.pushesBeforeFailure -= 1;
        }
        if (path !== SYNC_PATHS.push && this.pullsFail) {
          throw new TypeError("Failed to fetch");
        }
        const push = path === SYNC_PATHS.push;
        const hold = this.holdPush;
        if (push && hold !== null) {
          this.holdPush = null;
          hold.take(() => routes.push(browserRequest(path, init)));
          if (hold.answer !== null) return hold.answer;
          throw new TypeError("Failed to fetch");
        }
        const answer = await routes[push ? "push" : "pull"](
          browserRequest(path, init),
        );
        if (push && answer.ok) {
          const { results } = (await answer.clone().json()) as PushResponse;
          this.refused += results.filter(
            ({ status }) => status === "rejected",
          ).length;
        }
        const before = push ? this.beforePushAnswer : this.beforePullAnswer;
        if (push) this.beforePushAnswer = null;
        else this.beforePullAnswer = null;
        await before?.();
        return answer;
      },
    });
  }

  /** Synchronises; the push reaches the server, and its answer is lost. */
  async syncAndLoseAnswer(): Promise<void> {
    this.beforePushAnswer = () =>
      Promise.reject(new TypeError("Failed to fetch"));
    await this.engine.sync();
    this.beforePushAnswer = null;
  }

  /**
   * Synchronises, and gives up on the push (ticket #322). Returns how it
   * reaches the server, which takes it whenever it arrives. `answer`: what
   * the device got instead of the answer of the server, if anything.
   */
  async syncAndGiveUp(
    answer: Response | null = null,
  ): Promise<() => Promise<Response>> {
    let deliver: (() => Promise<Response>) | undefined;
    const take = (held: () => Promise<Response>) => {
      deliver = held;
    };
    this.holdPush = { take, answer };
    await this.engine.sync();
    expect(this.engine.getState().status).not.toBe("synced");
    return deliver!;
  }

  /** Opens the application for the first time. */
  async install(): Promise<void> {
    await addInitialCategories(this.db);
  }

  async sync(): Promise<void> {
    await this.engine.sync();
    expect(this.engine.getState().status).toBe("synced");
    expect(await countPendingMutations(this.db)).toBe(0);
  }

  async rows(): Promise<Dataset> {
    const dataset = await readDataset(this.db);
    for (const table of TABLE_NAMES) {
      dataset[table].sort((a, b) => a.id.localeCompare(b.id));
    }
    return dataset;
  }
}

let a: Device;
let b: Device;

beforeAll(async () => {
  prepared = await prepareReusableDatabase();
});

afterAll(async () => {
  await prepared.drop();
});

// Each test finds the database as the migrations left it, with nothing of the
// tests before: a device receives everything the server has.
beforeEach(async () => {
  database = await prepared.open();
  a = new Device(ALICE);
  b = new Device(BOB);
  await a.install();
  await b.install();
});

afterEach(async () => {
  await a.db.delete();
  await b.db.delete();
  await database.close();
});

/** Both devices send what they have, then receive what the other sent. */
async function converge(): Promise<void> {
  await a.sync();
  await b.sync();
  await a.sync();
  expect(await b.rows()).toEqual(await a.rows());
}

async function journalOutcomes(): Promise<Record<string, number>> {
  const { rows } = await database.client.query<{
    outcome: string;
    count: number;
  }>(
    "select outcome, count(*)::int as count from sync_journal group by outcome",
  );
  return Object.fromEntries(rows.map((row) => [row.outcome, row.count]));
}

async function newDish(device: Device, name: string): Promise<string> {
  return device.store.dishes.save({ name, categoryIds: [], ingredients: [] });
}

describe("two devices of the household", () => {
  it("end up with the same data after ordinary gestures on both", async () => {
    const [starter] = await a.db.categories.toArray();
    const market = await a.store.stores.create({ label: "Marché" });
    await a.store.stores.create({ label: "Supermarché" });
    const gratin = await a.store.dishes.save({
      name: "Gratin dauphinois",
      categoryIds: [starter!.id],
      ingredients: [
        { label: "Pommes de terre", defaultStoreId: market },
        { label: "Crème", defaultStoreId: null },
      ],
    });
    await a.store.meals.addDishes(DINNER, [gratin]);
    const salt = await a.store.shopping.addItem({
      label: "Sel",
      storeId: null,
    });
    await a.store.shopping.updateItem(salt, { storeId: market });
    const list = selectShoppingList(await readSnapshot(a.db), WEEK);
    // Checking a planned ingredient creates its row.
    await a.store.shopping.setChecked(
      list.lines.find((line) => line.label === "Crème")!,
      true,
    );
    await a.store.shopping.moveToStore(
      list.lines.find((line) => line.label === "Pommes de terre")!,
      null,
    );

    const soup = await b.store.dishes.save({
      name: "Soupe de courge",
      categoryIds: [],
      ingredients: [{ label: "Courge", defaultStoreId: null }],
    });
    await b.store.meals.addDishes(DINNER, [soup]);
    await b.store.categories.create({ label: "Fêtes" });

    await converge();

    // Nothing a screen can do is refused or set aside by the server.
    expect(await journalOutcomes()).toEqual({
      applied: expect.any(Number),
    });
    const rows = await b.rows();
    expect(rows.dishes.map((dish) => dish.name).sort()).toEqual([
      "Gratin dauphinois",
      "Soupe de courge",
    ]);
    expect(rows.mealDishes).toHaveLength(2);
    expect(rows.shoppingItems).toHaveLength(3);
    // Every row now comes from the server, the initial categories included.
    for (const table of TABLE_NAMES) {
      for (const row of rows[table]) {
        expect(row.serverVersion, table).toBeGreaterThan(0);
      }
    }
    expect(selectShoppingList(await readSnapshot(b.db), WEEK).lines).toEqual(
      selectShoppingList(await readSnapshot(a.db), WEEK).lines,
    );
  });

  it("receive the rest when a row in base cannot be read, then the row once put right (ticket #219)", async () => {
    const [salt, rice] = await a.store.shopping.addItems(["Sel", "Riz"], null);
    await a.sync();
    const setCheckedAt = (time: string | null) =>
      database.client.query(
        "update shopping_items set checked_at = $2 where id = $1",
        [salt, time],
      );
    // Written by hand: no push leaves such a row.
    await setCheckedAt("10000-01-01T00:00:00Z");

    await b.sync();
    expect(b.engine.getState()).toMatchObject({ status: "synced" });
    expect(await b.db.shoppingItems.get(rice!)).toMatchObject({ label: "Riz" });
    expect(await b.db.shoppingItems.get(salt!)).toBe(undefined);
    expect(await readUnreadableRows(b.db)).toMatchObject([
      { table: "shoppingItems", id: salt, column: "checkedAt" },
    ]);
    // A goes on too: with the row as it was, and its own gestures sent.
    await a.store.shopping.addItem({ label: "Thym", storeId: null });
    await a.sync();
    expect(a.engine.getState()).toMatchObject({ status: "synced" });
    expect(await countPendingMutations(a.db)).toBe(0);
    expect(await a.db.shoppingItems.get(salt!)).toMatchObject({ label: "Sel" });

    await setCheckedAt(null);
    await converge();
    expect(await b.db.shoppingItems.count()).toBe(3);
    expect(await readUnreadableRows(a.db)).toEqual([]);
    expect(await readUnreadableRows(b.db)).toEqual([]);
  });

  it("share the link of a recipe, which a rename on the other side keeps", async () => {
    const link = "https://recettes.example.test/tajine";
    const dishId = await a.store.dishes.save({
      name: "Tajine",
      recipeUrl: link,
      categoryIds: [],
      ingredients: [],
    });
    await converge();
    expect(await b.db.dishes.get(dishId)).toMatchObject({ recipeUrl: link });

    // As the form saves it: the link left alone is not sent again.
    await b.store.dishes.save({
      id: dishId,
      name: "Tajine aux olives",
      recipeUrl: link,
      categoryIds: [],
      ingredients: [],
    });
    expect((await b.db.mutations.toArray()).map((m) => m.fields)).toEqual([
      { name: "Tajine aux olives" },
    ]);
    await converge();

    expect(await a.db.dishes.get(dishId)).toMatchObject({
      name: "Tajine aux olives",
      recipeUrl: link,
    });
    expect(await countConflicts(a.db)).toBe(0);
  });

  it("keep the link through a device that ran the previous version, which gets it back", async () => {
    const link = "https://recettes.example.test/curry";
    const dishId = await a.store.dishes.save({
      name: "Curry",
      recipeUrl: link,
      categoryIds: [],
      ingredients: [],
    });
    await converge();

    // Bob's device on the previous version: the link dropped from what it
    // received, and a rename that says nothing of it.
    await b.db.dishes.update(dishId, { recipeUrl: null, course: "main" });
    await b.store.dishes.save({
      id: dishId,
      name: "Curry vert",
      categoryIds: [],
      ingredients: [],
    });
    await converge();
    expect(await a.db.dishes.get(dishId)).toMatchObject({
      name: "Curry vert",
      recipeUrl: link,
    });
    expect(await countConflicts(a.db)).toBe(0);
    expect(await countConflicts(b.db)).toBe(0);

    // Updated, version 7 of its database gives its dishes no link. Its
    // cursor is past the dish (the previous version, protocol 4 like this
    // one, kept syncing): pulling from it alone would never bring the link.
    await b.db.dishes.update(dishId, { recipeUrl: null });
    await b.sync();
    expect(await b.db.dishes.get(dishId)).toMatchObject({ recipeUrl: null });
    // So the upgrade asks for a reading of the server again, which does.
    await b.db.meta.put({ key: REREAD_FROM, value: 0 });
    await b.sync();
    expect(await b.db.dishes.get(dishId)).toMatchObject({ recipeUrl: link });
    expect(await b.rows()).toEqual(await a.rows());
  });

  it("tell a device of the previous version to update, then send what it kept once updated", async () => {
    const vegetables = await a.store.categories.create({
      label: "Légumes",
      color: "sage",
      icon: "carrot",
    });
    await a.sync();
    // B runs the previous version (protocol 3): same local database, same
    // queue, only the version it announces differs.
    const routes = createSyncRoutes(
      async () => ({ client: database.client, release: () => {} }),
      async () => b.session,
    );
    const previous = createSyncEngine({
      db: b.db,
      fetch: (input, init) => {
        const path = String(input);
        const body = { ...JSON.parse(String(init?.body)), schemaVersion: 3 };
        return routes[path === SYNC_PATHS.push ? "push" : "pull"](
          browserRequest(path, {
            ...init,
            body: JSON.stringify(body),
          }),
        );
      },
    });
    const soup = await newDish(b, "Soupe de légumes");
    const queued = await countPendingMutations(b.db);

    await previous.sync();

    expect(previous.getState()).toMatchObject({
      status: "error",
      failure: "outdated",
    });
    expect(await countPendingMutations(b.db)).toBe(queued);
    expect(await readRow(database, "dishes", soup)).toBeUndefined();

    // Updated: the same database syncs, its queue goes first.
    await b.sync();
    expect(await readRow(database, "dishes", soup)).toMatchObject({
      name: "Soupe de légumes",
    });
    expect(await b.db.categories.get(vegetables)).toMatchObject({
      icon: "carrot",
    });
  });

  it("share the default store, one only after two choices made offline", async () => {
    const market = await a.store.stores.create({ label: "Marché" });
    const grocer = await a.store.stores.create({ label: "Primeur" });
    await converge();

    await a.store.stores.setDefault(market);
    await converge();
    expect(await b.db.householdSettings.toArray()).toEqual([
      expect.objectContaining({ defaultStoreId: market }),
    ]);

    // Both choose offline; B's choice is the later one, and A syncs last.
    a.time = "2026-12-18T11:00:00.000Z";
    await a.store.stores.setDefault(null);
    b.time = "2026-12-18T11:05:00.000Z";
    await b.store.stores.setDefault(grocer);
    await b.sync();
    await a.sync();
    await converge();

    for (const device of [a, b]) {
      expect(await device.db.householdSettings.toArray()).toEqual([
        expect.objectContaining({ defaultStoreId: grocer, conflictOf: null }),
      ]);
      expect(
        (await device.db.stores.toArray()).filter(
          (store) => store.conflictOf !== null,
        ),
      ).toEqual([]);
    }
  });

  it("see the vegetable pictogram chosen on the other device", async () => {
    const vegetables = await a.store.categories.create({
      label: "Légumes",
      color: "sage",
      icon: "carrot",
    });
    await converge();
    expect(await b.db.categories.get(vegetables)).toMatchObject({
      icon: "carrot",
    });

    await b.store.categories.update(vegetables, { icon: "leaf" });
    await converge();
    expect(await a.db.categories.get(vegetables)).toMatchObject({
      icon: "leaf",
    });
  });

  it("share the course of a dish, which a device of the previous version keeps", async () => {
    // A new dish is a main; it is made a dessert, then reaches the other side.
    const dishId = await newDish(a, "Tarte Tatin");
    expect(await a.db.dishes.get(dishId)).toMatchObject({ course: "main" });
    await a.store.dishes.save({
      id: dishId,
      name: "Tarte Tatin",
      course: "dessert",
      categoryIds: [],
      ingredients: [],
    });
    await converge();
    expect(await b.db.dishes.get(dishId)).toMatchObject({ course: "dessert" });

    // Bob's device on the previous version: the course dropped from what it
    // received (a main after its upgrade), and a rename that says nothing of it.
    await b.db.dishes.update(dishId, { course: "main" });
    await b.store.dishes.save({
      id: dishId,
      name: "Tarte Tatin maison",
      course: "main",
      categoryIds: [],
      ingredients: [],
    });
    expect((await b.db.mutations.toArray()).map((m) => m.fields)).toEqual([
      { name: "Tarte Tatin maison" },
    ]);
    await converge();
    expect(await a.db.dishes.get(dishId)).toMatchObject({
      name: "Tarte Tatin maison",
      course: "dessert",
    });
    expect(await countConflicts(a.db)).toBe(0);

    // Updated, version 8 of its database reads the server again.
    await b.db.dishes.update(dishId, { course: "main" });
    await b.db.meta.put({ key: REREAD_FROM, value: 0 });
    await b.sync();
    expect(await b.db.dishes.get(dishId)).toMatchObject({ course: "dessert" });
    expect(await b.rows()).toEqual(await a.rows());
  });

  it("share the store of a dish without ingredient, which a rename on a device of the previous version keeps (ticket #124)", async () => {
    const market = await a.store.stores.create({ label: "Marché" });
    const dishId = await newDish(a, "Pizza");
    await a.store.dishes.save({
      id: dishId,
      name: "Pizza",
      defaultStoreId: market,
      categoryIds: [],
      ingredients: [],
    });
    await converge();
    expect(await b.db.dishes.get(dishId)).toMatchObject({
      defaultStoreId: market,
    });

    // Bob's device on the previous version: the store dropped from what it
    // received (none after its upgrade), and a rename that says nothing of it.
    await b.db.dishes.update(dishId, { defaultStoreId: null });
    await b.store.dishes.save({
      id: dishId,
      name: "Pizza maison",
      categoryIds: [],
      ingredients: [],
    });
    expect((await b.db.mutations.toArray()).map((m) => m.fields)).toEqual([
      { name: "Pizza maison" },
    ]);
    await converge();
    // The updated device still has the store.
    expect(await a.db.dishes.get(dishId)).toMatchObject({
      name: "Pizza maison",
      defaultStoreId: market,
    });
    expect(await countConflicts(a.db)).toBe(0);

    // Updated, version 10 of its database reads the server again.
    await b.db.meta.put({ key: REREAD_FROM, value: 0 });
    await b.sync();
    expect(await b.db.dishes.get(dishId)).toMatchObject({
      defaultStoreId: market,
    });
    expect(await b.rows()).toEqual(await a.rows());
  });

  it("keep both names of a dish renamed on each side, the second as a flagged copy", async () => {
    const dish = await newDish(a, "Gratin");
    await converge();

    await a.store.dishes.save({
      id: dish,
      name: "Gratin dauphinois",
      categoryIds: [],
      ingredients: [],
    });
    b.time = "2026-12-18T18:42:00.000Z";
    await b.store.dishes.save({
      id: dish,
      name: "Gratin de pommes de terre",
      categoryIds: [],
      ingredients: [],
    });
    await converge();

    for (const device of [a, b]) {
      expect(await device.db.dishes.get(dish)).toMatchObject({
        name: "Gratin dauphinois",
        conflictKind: null,
      });
      // What the "conflicts to sort" screen will need.
      expect(await countConflicts(device.db)).toBe(1);
      expect(await listConflicts(device.db)).toMatchObject([
        {
          table: "dishes",
          kind: "edit",
          row: { name: "Gratin de pommes de terre", conflictOf: dish },
          original: { id: dish, name: "Gratin dauphinois" },
          by: BOB.userId,
          // The name the session of Bob gave the server.
          byName: "Bob",
          at: "2026-12-18T18:42:00.000Z",
        },
      ]);
    }

    // Sorting it is an ordinary gesture, synchronised like the others.
    const [conflict] = await listConflicts(b.db);
    await b.store.dishes.remove(conflict!.row.id);
    await converge();

    expect(await countConflicts(a.db)).toBe(0);
    expect(await countConflicts(b.db)).toBe(0);
    expect((await a.db.dishes.get(dish))!.name).toBe("Gratin dauphinois");
  });

  it("keep a dish deleted on one side and completed on the other, flagged", async () => {
    const dish = await newDish(a, "Curry");
    await converge();

    a.time = "2026-12-18T07:30:00.000Z";
    await a.store.dishes.remove(dish, { today: WEEK });
    await b.store.dishes.save({
      id: dish,
      name: "Curry",
      categoryIds: [],
      ingredients: [{ label: "Lait de coco", defaultStoreId: null }],
    });
    await converge();

    for (const device of [a, b]) {
      expect(await device.db.dishes.get(dish)).toMatchObject({
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
        conflictAt: "2026-12-18T07:30:00.000Z",
      });
      expect(await device.db.dishIngredients.toArray()).toMatchObject([
        { dishId: dish, label: "Lait de coco", deletedAt: null },
      ]);
      expect(await listConflicts(device.db)).toMatchObject([
        { table: "dishes", kind: "delete", original: null, by: ALICE.userId },
      ]);
    }
  });

  it("let the last gesture win on a checked article, without a copy", async () => {
    const milk = await a.store.shopping.addItem({
      label: "Lait",
      storeId: null,
    });
    await converge();
    const line = (device: Device, checked: boolean) => ({
      sources: [
        { kind: "manual" as const, itemId: milk, checked, notUrgent: false },
      ],
    });

    // B checks at 9:50 then unchecks at 10:05; A checks at 10:00, offline,
    // and is the last one to reach the server.
    b.time = "2026-12-18T09:50:00.000Z";
    await b.store.shopping.setChecked(line(b, false), true);
    b.time = "2026-12-18T10:05:00.000Z";
    await b.store.shopping.setChecked(line(b, true), false);
    a.time = "2026-12-18T10:00:00.000Z";
    await a.store.shopping.setChecked(line(a, false), true);
    await b.sync();
    await a.sync();
    await b.sync();

    for (const device of [a, b]) {
      expect(await device.db.shoppingItems.toArray()).toMatchObject([
        { id: milk, checked: false, checkedAt: "2026-12-18T10:05:00.000Z" },
      ]);
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("find the order of a store and « pas urgent » on the other device, and the order again in the next list (ticket #138)", async () => {
    const labels = ["Café", "Ail", "Beurre"];
    for (const label of labels) {
      await a.store.shopping.addItem({ label, storeId: null });
    }
    await converge();
    const listOf = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK).lines;

    a.time = "2026-12-18T10:10:00.000Z";
    await a.store.shopping.placeLines(null, ["Beurre", "Café", "Ail"]);
    b.time = "2026-12-18T10:12:00.000Z";
    const cafe = (await listOf(b)).find((line) => line.label === "Café")!;
    await b.store.shopping.setNotUrgent(cafe, true);
    await converge();

    for (const device of [a, b]) {
      const lines = await listOf(device);
      expect(lines.map((line) => [line.label, line.notUrgent])).toEqual([
        ["Beurre", false],
        ["Café", true],
        ["Ail", false],
      ]);
      expect(await countConflicts(device.db)).toBe(0);
    }

    // Deleted, then typed again by B: the order comes back, the
    // mark does not.
    for (const line of await listOf(b)) {
      for (const source of line.sources) {
        await b.store.shopping.removeItem(source.itemId);
      }
    }
    for (const label of ["ail", "café", "beurre"]) {
      await b.store.shopping.addItem({ label, storeId: null });
    }
    await converge();
    for (const device of [a, b]) {
      const lines = await listOf(device);
      expect(lines.map((line) => [line.label, line.notUrgent])).toEqual([
        ["beurre", false],
        ["café", false],
        ["ail", false],
      ]);
    }
  });

  describe("« pas urgent » on one, check then move on the other, offline (ticket #138)", () => {
    const ORDERS = ["A first", "B first"] as const;
    const at = (time: string) => `2026-12-18T${time}:00.000Z`;

    /** A planned ingredient, in the list of both devices. */
    async function plannedArticle(touched: boolean) {
      const dish = await a.store.dishes.save({
        name: "Plat",
        categoryIds: [],
        ingredients: [{ label: "Câpres", defaultStoreId: null }],
      });
      await a.store.meals.addDishes(DINNER, [dish]);
      const market = await a.store.stores.create({ label: "Marché" });
      if (touched) {
        // Checked then unchecked once: its state row exists everywhere.
        a.time = at("09:00");
        await a.store.shopping.setChecked(await capers(a), true);
        a.time = at("09:01");
        await a.store.shopping.setChecked(await capers(a), false);
      }
      await converge();
      return market;
    }
    const capers = async (device: Device) =>
      (await lineList(device)).find((line) => line.labelKey === "câpres")!;
    const lineList = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK).lines;

    async function offline(market: string, order: (typeof ORDERS)[number]) {
      a.time = at("10:00");
      await a.store.shopping.setNotUrgent(await capers(a), true);
      b.time = at("10:05");
      await b.store.shopping.setChecked(await capers(b), true);
      b.time = at("10:06");
      await b.store.shopping.moveToStore(await capers(b), market);
      if (order === "A first") {
        await a.sync();
        await b.sync();
      } else {
        await b.sync();
        await a.sync();
      }
      await converge();
    }

    // An article never touched has no state row: both devices create it,
    // and the store it starts in says nothing of the move (ticket #148).
    it.each(
      ORDERS.flatMap((order) => [
        ["already in the state rows", order, true] as const,
        ["never touched", order, false] as const,
      ]),
    )(
      "an article %s: the mark, the check and the move are all kept (%s)",
      async (_, order, touched) => {
        const market = await plannedArticle(touched);
        await offline(market, order);

        for (const device of [a, b]) {
          const states = await device.db.shoppingItems.toArray();
          expect(states).toHaveLength(1);
          expect(states[0]).toMatchObject({
            checked: true,
            checkedAt: at("10:05"),
            storeId: market,
            storeOverridden: true,
            notUrgent: true,
            notUrgentAt: at("10:00"),
            conflictKind: null,
          });
          // Bought after being marked: the mark has fallen, as it should.
          expect(await capers(device)).toMatchObject({
            storeId: market,
            checked: true,
            notUrgent: false,
          });
          expect(await countConflicts(device.db)).toBe(0);
        }
      },
    );

    it.each(
      ORDERS.flatMap((order) => [
        [order, true] as const,
        [order, false] as const,
      ]),
    )(
      "moved only: it stays « pas urgent » in the other store (decision 7, %s, touched before: %s)",
      async (order, touched) => {
        const market = await plannedArticle(touched);
        a.time = at("10:00");
        await a.store.shopping.setNotUrgent(await capers(a), true);
        b.time = at("10:06");
        await b.store.shopping.moveToStore(await capers(b), market);
        if (order === "A first") {
          await a.sync();
          await b.sync();
        } else {
          await b.sync();
          await a.sync();
        }
        await converge();

        for (const device of [a, b]) {
          expect(await capers(device)).toMatchObject({
            storeId: market,
            checked: false,
            notUrgent: true,
          });
          expect(await countConflicts(device.db)).toBe(0);
        }
      },
    );

    it.each(ORDERS)(
      "an article never touched, checked on one and moved on the other: both kept, without copy (ticket #148, %s)",
      async (order) => {
        const market = await plannedArticle(false);
        a.time = at("10:00");
        await a.store.shopping.setChecked(await capers(a), true);
        b.time = at("10:02");
        await b.store.shopping.moveToStore(await capers(b), market);
        if (order === "A first") {
          await a.sync();
          await b.sync();
        } else {
          await b.sync();
          await a.sync();
        }
        await converge();

        for (const device of [a, b]) {
          expect(await device.db.shoppingItems.count()).toBe(1);
          expect(await capers(device)).toMatchObject({
            storeId: market,
            checked: true,
          });
          expect(await countConflicts(device.db)).toBe(0);
        }
      },
    );
  });

  it("show a dish without ingredient in the list, checked on one and then moved on the other", async () => {
    const lasagna = await newDish(a, "Lasagnes");
    const market = await a.store.stores.create({ label: "Marché" });
    await a.store.meals.addDishes(DINNER, [lasagna]);
    await converge();
    const dishLine = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
        (line) => line.label === "Lasagnes",
      );

    expect(await dishLine(b)).toMatchObject({ storeId: null, checked: false });
    a.time = "2026-12-18T10:00:00.000Z";
    await a.store.shopping.setChecked((await dishLine(a))!, true);
    await converge();
    b.time = "2026-12-18T10:01:00.000Z";
    await b.store.shopping.moveToStore((await dishLine(b))!, market);
    await converge();

    for (const device of [a, b]) {
      expect(await dishLine(device)).toMatchObject({
        storeId: market,
        checked: true,
      });
      expect(await countConflicts(device.db)).toBe(0);
    }

    // Once it has an ingredient, the ingredient replaces it on both devices.
    await b.store.dishes.save({
      id: lasagna,
      name: "Lasagnes",
      categoryIds: [],
      ingredients: [{ label: "Feuilles de lasagne", defaultStoreId: null }],
    });
    await converge();
    for (const device of [a, b]) {
      const labels = selectShoppingList(
        await readSnapshot(device.db),
        WEEK,
      ).lines.map((line) => line.label);
      expect(labels).toContain("Feuilles de lasagne");
      expect(labels).not.toContain("Lasagnes");
    }
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  });

  it("let the last gesture win on a dish without ingredient checked on both, without a copy", async () => {
    const lasagna = await newDish(a, "Lasagnes");
    await a.store.meals.addDishes(DINNER, [lasagna]);
    await converge();
    const dishLine = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
        (line) => line.label === "Lasagnes",
      )!;

    // Neither device has the state of the line yet: both create it.
    b.time = "2026-12-18T09:50:00.000Z";
    await b.store.shopping.setChecked(await dishLine(b), true);
    b.time = "2026-12-18T10:05:00.000Z";
    await b.store.shopping.setChecked(await dishLine(b), false);
    a.time = "2026-12-18T10:00:00.000Z";
    await a.store.shopping.setChecked(await dishLine(a), true);
    await b.sync();
    await a.sync();
    await b.sync();

    for (const device of [a, b]) {
      expect(await device.db.shoppingDishes.toArray()).toMatchObject([
        { checked: false, checkedAt: "2026-12-18T10:05:00.000Z" },
      ]);
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("drop a change the server refuses, and take its state instead", async () => {
    // A row this device has and the server has never heard of.
    const ghost = newId();
    await a.db.dishes.add({
      ...newRowDefaults(),
      id: ghost,
      name: "Fantôme",
      recipeUrl: null,
      course: "main",
      defaultStoreId: null,
      mergedInto: null,
    });
    await a.store.dishes.save({
      id: ghost,
      name: "Fantôme renommé",
      categoryIds: [],
      ingredients: [],
    });
    const real = await newDish(a, "Bien réel");

    await a.sync();

    expect(await a.db.dishes.get(ghost)).toBeUndefined();
    expect(await a.db.dishes.get(real)).toMatchObject({ name: "Bien réel" });
    expect((await journalOutcomes()).rejected).toBe(1);
  });
});

describe("sorting a conflict out, on two devices", () => {
  /** A dish renamed on each side: Bob's name goes to a flagged copy. */
  async function renamedOnBothSides(): Promise<string> {
    const dish = await a.store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: [{ label: "Pommes de terre", defaultStoreId: null }],
    });
    await a.store.meals.addDishes(DINNER, [dish]);
    await converge();
    // The same line on both sides: only the name changes.
    const [line] = await a.db.dishIngredients.toArray();
    const ingredients = [
      { id: line!.id, label: "Pommes de terre", defaultStoreId: null },
    ];
    await a.store.dishes.save({
      id: dish,
      name: "Gratin dauphinois",
      categoryIds: [],
      ingredients,
    });
    b.time = "2026-12-18T18:42:00.000Z";
    await b.store.dishes.save({
      id: dish,
      name: "Gratin de mamie",
      categoryIds: [],
      ingredients,
    });
    await converge();
    expect(await countConflicts(a.db)).toBe(1);
    return dish;
  }

  async function sort(device: Device, choice: ResolutionChoice) {
    const [conflict] = await listConflicts(device.db);
    expect(
      await resolveConflict(
        device.db,
        { table: conflict!.table, rowId: conflict!.row.id },
        choice,
        { today: WEEK, now: () => new Date(device.time) },
      ),
    ).toBe(true);
  }

  const liveDishes = async (device: Device) =>
    (await device.db.dishes.toArray()).filter((row) => row.deletedAt === null);

  it("keeps the version set aside on the dish in place, with its ingredients and meals", async () => {
    const dish = await renamedOnBothSides();

    await sort(a, "keepOther");
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect(await liveDishes(device)).toMatchObject([
        { id: dish, name: "Gratin de mamie", conflictKind: null },
      ]);
      expect(
        (await device.db.dishIngredients.toArray()).filter(
          (line) => line.deletedAt === null,
        ),
      ).toMatchObject([{ dishId: dish, label: "Pommes de terre" }]);
      expect(await device.db.mealDishes.toArray()).toMatchObject([
        { dishId: dish, deletedAt: null },
      ]);
    }
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  });

  it("keeps the version in place, the copy deleted everywhere", async () => {
    const dish = await renamedOnBothSides();

    await sort(b, "keepCurrent");
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect(await liveDishes(device)).toMatchObject([
        { id: dish, name: "Gratin dauphinois" },
      ]);
    }
  });

  it("keeps both dishes, the copy without its mention", async () => {
    const dish = await renamedOnBothSides();

    await sort(b, "keepBoth");
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      const names = (await liveDishes(device)).map((row) => row.name).sort();
      expect(names).toEqual(["Gratin dauphinois", "Gratin de mamie"]);
      expect(await device.db.dishes.get(dish)).toMatchObject({
        name: "Gratin dauphinois",
      });
    }
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  });

  it("loses nothing when both devices sort the same conflict differently, offline", async () => {
    await renamedOnBothSides();

    // Alice keeps both, Bob deletes the copy, before either has synced.
    await sort(a, "keepBoth");
    b.time = "2026-12-18T19:00:00.000Z";
    await sort(b, "keepCurrent");
    await converge();

    // The deletion of Bob met the change of Alice: the copy is kept, flagged
    // as a conflict of deletion, to sort again. Nothing was lost.
    for (const device of [a, b]) {
      expect(await listConflicts(device.db)).toMatchObject([
        {
          table: "dishes",
          kind: "delete",
          row: { name: "Gratin de mamie", deletedAt: null },
        },
      ]);
    }
    await sort(b, "remove");
    await converge();
    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect((await liveDishes(device)).map((row) => row.name)).toEqual([
        "Gratin dauphinois",
      ]);
    }
  });

  it("keeps or deletes a dish someone deleted while it was completed", async () => {
    const kept = await newDish(a, "Curry");
    const dropped = await newDish(a, "Tajine");
    await a.store.meals.addDishes(DINNER, [dropped]);
    await converge();
    a.time = "2026-12-18T07:30:00.000Z";
    await a.store.dishes.remove(kept, { today: WEEK });
    await a.store.dishes.remove(dropped, { today: WEEK });
    for (const id of [kept, dropped]) {
      await b.store.dishes.save({
        id,
        name: id === kept ? "Curry" : "Tajine",
        categoryIds: [],
        ingredients: [{ label: "Épices", defaultStoreId: null }],
      });
    }
    await converge();
    expect(await countConflicts(b.db)).toBe(2);

    const conflicts = await listConflicts(b.db);
    const resolve = (id: string, choice: ResolutionChoice) =>
      resolveConflict(b.db, { table: "dishes", rowId: id }, choice, {
        today: WEEK,
      });
    expect(conflicts.map((conflict) => conflict.row.id).sort()).toEqual(
      [kept, dropped].sort(),
    );
    await resolve(kept, "keep");
    await resolve(dropped, "remove");
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect(await device.db.dishes.get(kept)).toMatchObject({
        deletedAt: null,
        conflictKind: null,
      });
      expect((await device.db.dishes.get(dropped))!.deletedAt).not.toBeNull();
    }
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  });

  it("sorts a free text of a meal corrected on both sides", async () => {
    const note = await a.store.meals.addNote(DINNER, "Restes");
    await converge();
    await a.store.meals.renameNote(note, "Restes de gratin");
    await b.store.meals.renameNote(note, "Restes de curry");
    await converge();
    expect(await countConflicts(a.db)).toBe(1);

    await sort(a, "keepOther");
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect(
        (await device.db.mealNotes.toArray()).filter(
          (row) => row.deletedAt === null,
        ),
      ).toMatchObject([{ id: note, label: "Restes de curry" }]);
    }
  });

  it("sorts a dish without ingredient moved to two stores, like an ingredient (ticket #148)", async () => {
    const lasagna = await newDish(a, "Lasagnes");
    const market = await a.store.stores.create({ label: "Marché" });
    const grocer = await a.store.stores.create({ label: "Primeur" });
    await a.store.meals.addDishes(DINNER, [lasagna]);
    await converge();
    const dishLine = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
        (line) => line.label === "Lasagnes",
      )!;

    // Both create the state of the line, each in another store: the store
    // of the second one goes to a copy to sort, as for an ingredient.
    await a.store.shopping.moveToStore(await dishLine(a), market);
    await b.store.shopping.moveToStore(await dishLine(b), grocer);
    await converge();

    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(1);
      expect(await dishLine(device)).toMatchObject({ storeId: market });
    }
    await sort(b, "keepOther");
    await converge();
    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(0);
      expect(await dishLine(device)).toMatchObject({ storeId: grocer });
    }
  });
});

describe("bulk actions of the table, on two devices (ticket #107)", () => {
  // 200 dishes: near the default time limit when the machine is busy.
  it("send an action on 200 dishes made offline in several pushes, then its undo", async () => {
    const quick = await a.store.categories.create({ label: "Rapide" });
    const ids: string[] = [];
    for (let index = 0; index < 200; index += 1) {
      ids.push(await newDish(a, `Plat ${index + 1}`));
    }
    await a.store.meals.addDishes(DINNER, ids.slice(0, 50));
    await converge();

    // Offline on the device of Alice: three actions on the whole notebook.
    const added = await a.store.dishes.addCategory(ids, quick);
    const set = await a.store.dishes.setCourse(ids, "dessert");
    const removed = await a.store.dishes.removeMany(ids.slice(0, 100), {
      today: WEEK,
    });
    // More than one push: 200 links, 200 courses, 100 dishes and 50 meals.
    expect(await countPendingMutations(a.db)).toBe(550);
    await converge();

    expect(await journalOutcomes()).toEqual({ applied: expect.any(Number) });
    expect(await countConflicts(b.db)).toBe(0);
    const live = (rows: { deletedAt: string | null }[]) =>
      rows.filter((row) => row.deletedAt === null).length;
    expect(live(await b.db.dishes.toArray())).toBe(100);
    expect(
      (await b.db.dishes.toArray()).every((dish) => dish.course === "dessert"),
    ).toBe(true);
    expect(live(await b.db.mealDishes.toArray())).toBe(0);

    // « Annuler », once the actions have left: ordinary writes again.
    await a.store.dishes.undo(removed.changes);
    await a.store.dishes.undo(set.changes);
    await a.store.dishes.undo(added.changes);
    await converge();

    expect(await journalOutcomes()).toEqual({ applied: expect.any(Number) });
    expect(live(await b.db.dishes.toArray())).toBe(200);
    expect(live(await b.db.mealDishes.toArray())).toBe(50);
    expect(live(await b.db.dishCategories.toArray())).toBe(0);
    expect(
      (await b.db.dishes.toArray()).every((dish) => dish.course === "main"),
    ).toBe(true);
  }, 20_000);

  it("make no conflict copy for a stale action, except where both changed the same field", async () => {
    const quick = await a.store.categories.create({ label: "Rapide" });
    const gratin = await newDish(a, "Gratin");
    const salad = await newDish(a, "Salade");
    const soup = await newDish(a, "Soupe");
    await converge();

    // Bob, first: renames the gratin, adds « Rapide » to the salad, makes the
    // soup a starter.
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.dishes.save({
      id: gratin,
      name: "Gratin dauphinois",
      categoryIds: [],
      ingredients: [],
    });
    await b.store.dishes.addCategory([salad], quick);
    await b.store.dishes.setCourse([soup], "starter");
    await b.sync();

    // Alice, without having received it: « Rapide » and dessert for all.
    a.time = "2026-12-18T12:00:00.000Z";
    await a.store.dishes.addCategory([gratin, salad, soup], quick);
    await a.store.dishes.setCourse([gratin, salad, soup], "dessert");
    await converge();

    // One copy only: the course of the soup, chosen differently on each side.
    expect(await listConflicts(a.db)).toMatchObject([
      { table: "dishes", kind: "edit", row: { conflictOf: soup } },
    ]);
    expect(await a.db.dishes.get(gratin)).toMatchObject({
      name: "Gratin dauphinois",
      course: "dessert",
    });
    expect((await a.db.dishes.get(soup))!.course).toBe("starter");
    const links = (await a.db.dishCategories.toArray()).filter(
      (link) => link.deletedAt === null,
    );
    expect(links.map((link) => link.dishId).sort()).toEqual(
      [gratin, salad, soup].sort(),
    );
  });

  it("undo after the other device changed a dish leaves its change", async () => {
    const gratin = await newDish(a, "Gratin");
    const salad = await newDish(a, "Salade");
    await converge();

    const set = await a.store.dishes.setCourse([gratin, salad], "dessert");
    await converge();
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.dishes.setCourse([gratin], "starter");
    await converge();

    await a.store.dishes.undo(set.changes);
    await converge();

    expect((await b.db.dishes.get(gratin))!.course).toBe("starter");
    expect((await b.db.dishes.get(salad))!.course).toBe("main");
    expect(await countConflicts(b.db)).toBe(0);
  });
  it("keep the queue of a large action when the network goes between two pushes", async () => {
    const ids: string[] = [];
    for (let index = 0; index < 250; index += 1) {
      ids.push(await newDish(a, `Plat ${index + 1}`));
    }
    await converge();

    await a.store.dishes.setCourse(ids, "dessert");
    expect(await countPendingMutations(a.db)).toBe(250);
    // The first push of 200 arrives, the second does not.
    a.pushesBeforeFailure = 1;
    await a.engine.sync();
    expect(a.engine.getState().status).not.toBe("synced");
    expect(await countPendingMutations(a.db)).toBe(50);

    a.pushesBeforeFailure = null;
    await converge();
    expect(
      (await b.db.dishes.toArray()).filter((dish) => dish.course === "dessert"),
    ).toHaveLength(250);
    expect(await countConflicts(b.db)).toBe(0);
  });

  it("flag only the dishes completed on the other side when a stale bulk deletion arrives", async () => {
    const gratin = await newDish(a, "Gratin");
    const salad = await newDish(a, "Salade");
    const soup = await newDish(a, "Soupe");
    await converge();

    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.dishes.save({
      id: salad,
      name: "Salade",
      categoryIds: [],
      ingredients: [{ label: "Tomates", defaultStoreId: null }],
    });
    await b.sync();
    a.time = "2026-12-18T12:00:00.000Z";
    await a.store.dishes.removeMany([gratin, salad, soup], { today: WEEK });
    await converge();

    // The salad comes back flagged; the two others stay deleted.
    expect(await listConflicts(a.db)).toMatchObject([
      { table: "dishes", kind: "delete", row: { id: salad } },
    ]);
    expect((await a.db.dishes.get(gratin))!.deletedAt).not.toBeNull();
    expect((await a.db.dishes.get(soup))!.deletedAt).not.toBeNull();
  });

  it("undo writes nothing on a dish the other device deleted meanwhile", async () => {
    const quick = await a.store.categories.create({ label: "Rapide" });
    const gratin = await newDish(a, "Gratin");
    const salad = await newDish(a, "Salade");
    await converge();

    const added = await a.store.dishes.addCategory([gratin, salad], quick);
    await converge();
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.dishes.remove(gratin, { today: WEEK });
    await converge();

    await a.store.dishes.undo(added.changes);
    expect(await countPendingMutations(a.db)).toBe(1);
    await converge();

    expect((await b.db.dishes.get(gratin))!.deletedAt).not.toBeNull();
    expect(await countConflicts(b.db)).toBe(0);
    const links = (await b.db.dishCategories.toArray()).filter(
      (link) => link.deletedAt === null,
    );
    expect(links.map((link) => link.dishId)).toEqual([gratin]);
  });
});

describe("the order of addition of the shopping list (ticket #158)", () => {
  const labels = async (device: Device) =>
    selectShoppingList(await readSnapshot(device.db), WEEK).lines.map(
      (line) => line.label,
    );

  it("is the same on both devices once synchronised, offline additions and an import included", async () => {
    // Both offline. A adds two articles, then plans a dish; B imports a list.
    await a.store.shopping.addItem({ label: "Pain", storeId: null });
    await a.store.shopping.addItem({ label: "Yaourts", storeId: null });
    const gratin = await a.store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: [
        { label: "Pommes de terre", defaultStoreId: null },
        { label: "Crème", defaultStoreId: null },
      ],
    });
    await a.store.meals.addDishes(DINNER, [gratin]);
    await b.store.shopping.addItems(["Tomates", "Courgettes", "Ail"], null);

    // Not sent yet: each its own at the end, in the order of its queue.
    expect(await labels(a)).toEqual([
      "Pain",
      "Yaourts",
      "Pommes de terre",
      "Crème",
    ]);
    expect(await labels(b)).toEqual(["Tomates", "Courgettes", "Ail"]);

    // A reaches the server first: its push comes first, in its order.
    await converge();
    const order = [
      "Pain",
      "Yaourts",
      "Pommes de terre",
      "Crème",
      "Tomates",
      "Courgettes",
      "Ail",
    ];
    expect(await labels(a)).toEqual(order);
    expect(await labels(b)).toEqual(order);

    // A new article goes at the end, on both.
    await b.store.shopping.addItem({ label: "Beurre", storeId: null });
    await converge();
    expect(await labels(a)).toEqual([...order, "Beurre"]);
    expect(await labels(b)).toEqual([...order, "Beurre"]);
  });

  it("keeps the place of an article deleted then put back by « Annuler », on both", async () => {
    const ids = [];
    for (const label of ["Pain", "Yaourts", "Beurre"]) {
      ids.push(await a.store.shopping.addItem({ label, storeId: null }));
    }
    await converge();
    await b.store.shopping.removeItem(ids[1]!);
    await b.store.shopping.restoreItem(ids[1]!);
    await converge();
    expect(await labels(a)).toEqual(["Pain", "Yaourts", "Beurre"]);
    expect(await labels(b)).toEqual(["Pain", "Yaourts", "Beurre"]);
  });
});

describe("an article of the menu taken out of the list (ticket #159)", () => {
  const list = async (device: Device) =>
    selectShoppingList(await readSnapshot(device.db), WEEK);
  const lineOf = async (device: Device, label: string) =>
    (await list(device)).lines.find((line) => line.label === label);

  /** A plans a dish with « Câpres » and a dish without ingredient. */
  async function planned() {
    const capers = await a.store.dishes.save({
      name: "Plat aux câpres",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: null }],
    });
    const gratin = await newDish(a, "Gratin");
    await a.store.meals.addDishes(DINNER, [capers, gratin]);
    await converge();
  }

  it("is gone on the other device too, and both menus keep the dishes", async () => {
    await planned();
    expect((await list(b)).remainingCount).toBe(2);

    a.time = "2026-12-18T10:00:00.000Z";
    await a.store.shopping.removeLine((await lineOf(a, "Câpres"))!);
    await a.store.shopping.removeLine((await lineOf(a, "Gratin"))!);
    await converge();

    for (const device of [a, b]) {
      expect((await list(device)).lines).toEqual([]);
      expect((await list(device)).remainingCount).toBe(0);
      const meals = await device.db.mealDishes.toArray();
      expect(meals).toHaveLength(2);
      expect(meals.every((meal) => meal.deletedAt === null)).toBe(true);
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("« Annuler » after the other device checked it meanwhile: both gestures kept, it is back checked on both", async () => {
    await planned();
    a.time = "2026-12-18T10:00:00.000Z";
    const removed = await a.store.shopping.removeLine(
      (await lineOf(a, "Câpres"))!,
    );
    await a.sync();
    // B has not received it: it checks the article it still shows.
    b.time = "2026-12-18T10:02:00.000Z";
    await b.store.shopping.setChecked((await lineOf(b, "Câpres"))!, true);
    a.time = "2026-12-18T10:05:00.000Z";
    await a.store.shopping.restoreLine(removed);
    await converge();

    for (const device of [a, b]) {
      expect(await lineOf(device, "Câpres")).toMatchObject({ checked: true });
      expect(await device.db.shoppingItems.toArray()).toMatchObject([
        {
          checked: true,
          checkedAt: "2026-12-18T10:02:00.000Z",
          removed: false,
          removedAt: "2026-12-18T10:05:00.000Z",
        },
      ]);
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("known limit: taken out after a move that went to a copy, it follows the copy, and the article is back with a conflict to sort", async () => {
    const lasagna = await newDish(a, "Lasagnes");
    const market = await a.store.stores.create({ label: "Marché" });
    const grocer = await a.store.stores.create({ label: "Primeur" });
    await a.store.meals.addDishes(DINNER, [lasagna]);
    await converge();

    // Both move it offline, each to another store; B then takes it out.
    await a.store.shopping.moveToStore((await lineOf(a, "Lasagnes"))!, market);
    await b.store.shopping.moveToStore((await lineOf(b, "Lasagnes"))!, grocer);
    b.time = "2026-12-18T10:05:00.000Z";
    await b.store.shopping.removeLine((await lineOf(b, "Lasagnes"))!);
    await converge();

    // The move of B is set aside in a copy, and its later gestures follow
    // it there, as a check or « pas urgent » do (ticket #138): the line in
    // place shows, with a conflict to sort, on both.
    for (const device of [a, b]) {
      expect(await countConflicts(device.db)).toBe(1);
      expect(await lineOf(device, "Lasagnes")).toMatchObject({
        storeId: market,
      });
      const copies = (await device.db.shoppingDishes.toArray()).filter(
        (row) => row.conflictOf !== null,
      );
      expect(copies).toMatchObject([{ storeId: grocer, removed: true }]);
    }
  });

  it("stays out when the other device checked it before, offline: the removal is the latest", async () => {
    await planned();
    b.time = "2026-12-18T09:58:00.000Z";
    await b.store.shopping.setChecked((await lineOf(b, "Câpres"))!, true);
    a.time = "2026-12-18T10:00:00.000Z";
    await a.store.shopping.removeLine((await lineOf(a, "Câpres"))!);
    await converge();

    for (const device of [a, b]) {
      expect(await lineOf(device, "Câpres")).toBeUndefined();
    }
  });
});

describe("the regular items, on two devices (ticket #164)", () => {
  const add = async (device: Device, label: string, storeId?: string) =>
    (await device.store.regularItems.create({
      label,
      storeId: storeId ?? null,
    }))!;
  const listed = async (device: Device) =>
    selectRegularItems(await readSnapshot(device.db)).map((item) => item.label);

  it("are the same list in the same order, whoever added and moved", async () => {
    const milk = await add(a, "Lait");
    await add(a, "Œufs");
    await converge();
    // Offline on both: an article at the same place, and a move.
    await add(a, "Miel");
    await add(b, "Café");
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.regularItems.move(milk, 1);
    await converge();

    expect(await listed(a)).toEqual(await listed(b));
    expect((await listed(a)).slice(0, 2)).toEqual(["Œufs", "Lait"]);
    expect((await listed(a)).slice(2).sort()).toEqual(["Café", "Miel"]);
    expect(await countConflicts(a.db)).toBe(0);
  });

  it("are one article when both create the same name offline, in one store", async () => {
    await add(a, "Lait");
    await add(b, " Lait ");
    await converge();
    expect(await a.db.regularItems.count()).toBe(1);
  });

  it("known limit: are one article and a copy to sort when the case of the name differs", async () => {
    await add(a, "Lait");
    await add(b, "lait");
    await converge();
    expect(await listed(a)).toEqual(["Lait"]);
    const [conflict] = await listConflicts(a.db);
    const aside = { table: "regularItems" as const, rowId: conflict!.row.id };
    await resolveConflict(a.db, aside, "keepCurrent", { today: WEEK });
    await converge();
    expect(await listed(b)).toEqual(["Lait"]);
    expect(await countConflicts(b.db)).toBe(0);
  });

  it("put back a name deleted: with its new store, the other device sees it at the end", async () => {
    const market = await a.store.stores.create({ label: "Marché" });
    const milk = await add(a, "Lait");
    await add(a, "Œufs");
    await converge();
    await b.store.regularItems.remove(milk);
    await converge();
    expect(await listed(a)).toEqual(["Œufs"]);

    a.time = "2026-12-18T11:00:00.000Z";
    expect(await add(a, "Lait", market)).toBe(milk);
    await converge();
    expect(await listed(b)).toEqual(["Œufs", "Lait"]);
    expect(await b.db.regularItems.get(milk)).toMatchObject({
      storeId: market,
      conflictKind: null,
    });
    expect(await countConflicts(b.db)).toBe(0);
  });

  it("known limit: renamed on one, created on the other to one name, both stay, and one can be renamed or deleted", async () => {
    const plain = await add(a, "Yaourts nature");
    await converge();
    await a.store.regularItems.update(plain, { label: "Yaourts" });
    const created = await add(b, "Yaourts");
    await converge();

    expect(await listed(a)).toEqual(["Yaourts", "Yaourts"]);
    expect(await countConflicts(a.db)).toBe(0);
    // Changing one without its name, then its name, then deleting the other.
    const market = await a.store.stores.create({ label: "Marché" });
    expect(await a.store.regularItems.update(plain, { storeId: market })).toBe(
      true,
    );
    expect(
      await a.store.regularItems.update(plain, { label: "Yaourts grecs" }),
    ).toBe(true);
    await converge();
    expect((await listed(b)).sort()).toEqual(["Yaourts", "Yaourts grecs"]);
    await b.store.regularItems.remove(created);
    await converge();
    expect(await listed(a)).toEqual(["Yaourts grecs"]);
  });

  it("sort two stores given on both sides: the version set aside carries its store, without keeping two of one name", async () => {
    const market = await a.store.stores.create({ label: "Marché" });
    const milk = await add(a, "Lait");
    await converge();
    const bakery = await b.store.stores.create({ label: "Boulangerie" });
    await a.store.regularItems.update(milk, { storeId: market });
    await b.store.regularItems.update(milk, { storeId: bakery });
    await converge();

    const [conflict] = await listConflicts(a.db);
    const aside = { table: "regularItems" as const, rowId: conflict!.row.id };
    const options = { today: WEEK };
    expect(await resolveConflict(a.db, aside, "keepBoth", options)).toBe(false);
    expect(await resolveConflict(a.db, aside, "keepOther", options)).toBe(true);
    await converge();
    expect(await listed(b)).toEqual(["Lait"]);
    expect(await b.db.regularItems.get(milk)).toMatchObject({
      storeId: bakery,
    });
    expect(await countConflicts(b.db)).toBe(0);
  });
});

describe("the note of a meal, on two devices (ticket #179)", () => {
  const id = mealRemarkId(DINNER.date, DINNER.slot);
  const options = { today: WEEK };
  /** The notes of the dinner, as the Menus view reads them. */
  const shown = async (device: Device) =>
    selectMeals(await readSnapshot(device.db), WEEK, 1)[0]!.remarks.dinner.map(
      ({ remark }) => remark.label,
    );
  const conflicts = async (device: Device) =>
    (await listConflicts(device.db)).map(({ kind, row, byName }) => [
      kind,
      (row as { label: string }).label,
      byName,
    ]);
  const resolveOn = async (device: Device, choice: ResolutionChoice) => {
    const [conflict] = await listConflicts(device.db);
    return resolveConflict(
      device.db,
      { table: "mealRemarks", rowId: conflict!.row.id },
      choice,
      options,
    );
  };

  /** Both send what they have, in the order given, then receive the rest. */
  async function settle(order: "A first" | "B first") {
    if (order === "B first") await b.sync();
    await converge();
    expect(await shown(b)).toEqual(await shown(a));
    expect(await conflicts(b)).toEqual(await conflicts(a));
  }

  it("is written on one, read, changed and taken out on the other", async () => {
    await a.store.meals.addRemark(DINNER, "6 personnes");
    await converge();
    expect(await shown(b)).toEqual(["6 personnes"]);
    await b.store.meals.changeRemark(id, "8 personnes");
    await converge();
    expect(await shown(a)).toEqual(["8 personnes"]);
    await a.store.meals.removeRemark(id);
    await converge();
    expect(await shown(b)).toEqual([]);
    // Written again by the one who did not take it out: the same row.
    expect(await b.store.meals.addRemark(DINNER, "10 personnes")).toBe(id);
    await converge();
    expect(await shown(a)).toEqual(["10 personnes"]);
    expect(await countConflicts(a.db)).toBe(0);
  });

  describe.each(["A first", "B first"] as const)("%s", (order) => {
    const label = { A: "6 personnes", B: "8 personnes" };
    const name = { A: "Alice", B: "Bob" };
    const [first, second] =
      order === "A first" ? (["A", "B"] as const) : (["B", "A"] as const);

    it.each(["written", "changed"] as const)(
      "%s on both, offline: one in place, sorted by keeping either",
      async (gesture) => {
        for (const choice of ["keepCurrent", "keepOther"] as const) {
          if (gesture === "changed" || choice === "keepOther") {
            await a.store.meals.addRemark(DINNER, "4 personnes");
            await converge();
            await a.store.meals.changeRemark(id, label.A);
            await b.store.meals.changeRemark(id, label.B);
          } else {
            await a.store.meals.addRemark(DINNER, label.A);
            await b.store.meals.addRemark(DINNER, label.B);
          }
          await settle(order);
          // Menus shows the one in place, the other waits to be sorted.
          expect(await shown(a)).toEqual([label[first]]);
          expect(await conflicts(a)).toEqual([
            ["edit", label[second], name[second]],
          ]);

          expect(await resolveOn(b, "keepBoth")).toBe(false);
          expect(await resolveOn(b, choice)).toBe(true);
          await settle(order);
          expect(await shown(a)).toEqual([
            label[choice === "keepCurrent" ? first : second],
          ]);
          expect(await conflicts(a)).toEqual([]);
        }
      },
    );

    it.each(["keep", "remove"] as const)(
      "taken out on one, changed on the other: kept until sorted (%s)",
      async (choice) => {
        await a.store.meals.addRemark(DINNER, "4 personnes");
        await converge();
        await a.store.meals.removeRemark(id);
        await b.store.meals.changeRemark(id, label.B);
        await settle(order);
        expect(await shown(a)).toEqual([label.B]);
        expect(await conflicts(a)).toEqual([["delete", label.B, "Alice"]]);

        expect(await resolveOn(a, choice)).toBe(true);
        await settle(order);
        expect(await shown(b)).toEqual(choice === "keep" ? [label.B] : []);
        expect(await conflicts(b)).toEqual([]);
      },
    );
  });

  it("goes to the next row of the meal, the same on both, when the first holds a note moved elsewhere", async () => {
    await a.store.meals.addRemark(DINNER, "4 personnes");
    await converge();
    // What #180 will write: the note follows its meal.
    await write(a.db, (tx) =>
      tx.update("mealRemarks", id, { date: "2026-12-22", slot: "lunch" }),
    );
    await converge();

    const next = mealRemarkId(DINNER.date, DINNER.slot, 1);
    expect(await a.store.meals.addRemark(DINNER, "6 personnes")).toBe(next);
    expect(await b.store.meals.addRemark(DINNER, "8 personnes")).toBe(next);
    await converge();
    expect(await shown(b)).toEqual(["6 personnes"]);
    expect(await conflicts(b)).toEqual([["edit", "8 personnes", "Bob"]]);
    expect(await b.db.mealRemarks.get(id)).toMatchObject({
      date: "2026-12-22",
      slot: "lunch",
      label: "4 personnes",
      deletedAt: null,
    });
  });

  it("is left out by a device of the previous version, which gets it once updated", async () => {
    const dish = await newDish(a, "Curry");
    await a.store.meals.addDishes(DINNER, [dish]);
    await a.store.meals.addRemark(DINNER, "6 personnes");
    await converge();
    // Bob's device on the previous version: it dropped the rows of a table
    // it does not know, and its cursor went past them.
    await b.db.mealRemarks.clear();
    await b.store.meals.removeDish(DINNER, dish);
    await a.sync();
    await b.sync();
    await a.sync();
    expect(await shown(b)).toEqual([]);
    // What it does to the meal leaves the note as it is.
    expect(await shown(a)).toEqual(["6 personnes"]);
    expect(await countConflicts(a.db)).toBe(0);

    // Updated, version 16 of its database reads the server again.
    await b.db.meta.put({ key: REREAD_FROM, value: 0 });
    await b.sync();
    expect(await shown(b)).toEqual(["6 personnes"]);
    expect(await b.rows()).toEqual(await a.rows());
  });
});

describe("the taken articles of a store cleared (ticket #162)", () => {
  // The day of the gestures: an article typed by hand taken before the
  // window has left the list by itself.
  const TODAY = "2026-12-18";
  const list = async (device: Device) =>
    selectShoppingList(await readSnapshot(device.db), TODAY);
  const lineOf = async (device: Device, label: string) =>
    (await list(device)).lines.find((line) => line.label === label);
  const labels = async (device: Device) =>
    (await list(device)).lines.map((line) => line.label).sort();
  const clear = async (device: Device, storeId: string | null) =>
    device.store.shopping.clearTaken(
      (await list(device)).lines.filter(
        (line) => line.storeId === storeId && line.checked,
      ),
    );

  /**
   * In « Marché », « Câpres » of the menu and « Piles » typed by hand, both
   * taken, and « Riz » to buy; without store, « Pain », taken.
   */
  async function filled() {
    const market = await a.store.stores.create({ label: "Marché" });
    const capers = await a.store.dishes.save({
      name: "Plat aux câpres",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: market }],
    });
    await a.store.meals.addDishes(DINNER, [capers]);
    await a.store.shopping.addItems(["Piles", "Riz"], market);
    await a.store.shopping.addItem({ label: "Pain", storeId: null });
    a.time = "2026-12-18T09:00:00.000Z";
    for (const label of ["Câpres", "Piles", "Pain"]) {
      await a.store.shopping.setChecked((await lineOf(a, label))!, true);
    }
    await converge();
    return market;
  }

  it("the other device sees the store emptied, then filled again by « Annuler »", async () => {
    const market = await filled();
    expect(await labels(b)).toEqual(["Câpres", "Pain", "Piles", "Riz"]);

    a.time = "2026-12-18T10:00:00.000Z";
    const cleared = await clear(a, market);
    await converge();
    for (const device of [a, b]) {
      expect(await labels(device)).toEqual(["Pain", "Riz"]);
      const meals = await device.db.mealDishes.toArray();
      expect(meals.map((meal) => meal.deletedAt)).toEqual([null]);
      expect(await countConflicts(device.db)).toBe(0);
    }

    a.time = "2026-12-18T10:01:00.000Z";
    await a.store.shopping.restoreLine(cleared);
    await converge();
    for (const device of [a, b]) {
      expect(await labels(device)).toEqual(["Câpres", "Pain", "Piles", "Riz"]);
      expect(await lineOf(device, "Câpres")).toMatchObject({ checked: true });
      expect(await lineOf(device, "Piles")).toMatchObject({ checked: true });
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  describe.each([
    { first: "the clearing", sender: () => a },
    { first: "the uncheck", sender: () => b },
  ])("against an uncheck, $first reaching the server first", ({ sender }) => {
    it("an uncheck made after it: the article of the menu is back to buy", async () => {
      const market = await filled();
      a.time = "2026-12-18T10:00:00.000Z";
      b.time = "2026-12-18T10:02:00.000Z";
      await clear(a, market);
      await b.store.shopping.setChecked((await lineOf(b, "Câpres"))!, false);
      await sender().sync();
      await converge();
      for (const device of [a, b]) {
        // Article by article: the other one of the store stays cleared.
        expect(await labels(device)).toEqual(["Câpres", "Pain", "Riz"]);
        expect(await lineOf(device, "Câpres")).toMatchObject({
          checked: false,
        });
        expect(await countConflicts(device.db)).toBe(0);
      }
    });

    it("an uncheck made before it: the article of the menu stays cleared", async () => {
      const market = await filled();
      b.time = "2026-12-18T09:58:00.000Z";
      a.time = "2026-12-18T10:00:00.000Z";
      await b.store.shopping.setChecked((await lineOf(b, "Câpres"))!, false);
      await clear(a, market);
      await sender().sync();
      await converge();
      for (const device of [a, b]) {
        expect(await labels(device)).toEqual(["Pain", "Riz"]);
        expect(await countConflicts(device.db)).toBe(0);
      }
    });

    // The rule of a deletion against a change (ADR 0001), as when one
    // article is deleted: nothing is lost, the household sorts it.
    it("an article typed by hand: it is back to buy, with a conflict to sort", async () => {
      const market = await filled();
      a.time = "2026-12-18T10:00:00.000Z";
      b.time = "2026-12-18T10:02:00.000Z";
      await clear(a, market);
      await b.store.shopping.setChecked((await lineOf(b, "Piles"))!, false);
      await sender().sync();
      await converge();
      for (const device of [a, b]) {
        expect(await labels(device)).toEqual(["Pain", "Piles", "Riz"]);
        expect(await lineOf(device, "Piles")).toMatchObject({ checked: false });
        expect(await listConflicts(device.db)).toMatchObject([
          { table: "shoppingItems", kind: "delete" },
        ]);
      }
    });
  });
});

describe("a meal moved to another slot (ticket #180)", () => {
  const THURSDAY: MealRef = { date: "2026-12-24", slot: "dinner" };
  const FRIDAY: MealRef = { date: "2026-12-25", slot: "dinner" };
  const SATURDAY: MealRef = { date: "2026-12-26", slot: "lunch" };
  const at = (time: string) => `2026-12-18T${time}:00.000Z`;
  const ORDERS = ["A first", "B first"] as const;

  const shown = async (device: Device, { date, slot }: MealRef) => {
    const [day] = selectMeals(await readSnapshot(device.db), date, 1);
    return day.items[slot]
      .map((item) => (item.kind === "dish" ? item.dish.name : item.note.label))
      .sort();
  };
  const notesOf = async (device: Device, { date, slot }: MealRef) => {
    const [day] = selectMeals(await readSnapshot(device.db), date, 1);
    return day.remarks[slot].map(({ remark }) => remark.label).sort();
  };
  const week = async (device: Device) => ({
    thursday: await shown(device, THURSDAY),
    friday: await shown(device, FRIDAY),
    saturday: await shown(device, SATURDAY),
  });
  const lineOf = async (device: Device, label: string) =>
    selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
      (line) => line.label === label,
    )!;

  /** Thursday: a gratin (« Crème », « Sel ») and « Pain »; Friday: a soup. */
  async function planned() {
    const gratin = await a.store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: ["Crème", "Sel"].map((label) => ({
        label,
        defaultStoreId: null,
      })),
    });
    const soup = await newDish(a, "Soupe");
    const tart = await newDish(a, "Tarte");
    await a.store.meals.addDishes(THURSDAY, [gratin]);
    const text = await a.store.meals.addNote(THURSDAY, "Pain");
    await a.store.meals.addDishes(FRIDAY, [soup]);
    a.time = at("09:00");
    await a.store.shopping.setChecked(await lineOf(a, "Crème"), true);
    await converge();
    a.time = at("10:00");
    b.time = at("09:30");
    return { gratin, soup, tart, text };
  }

  /** Checks an article for one meal only, as unfolding its line does. */
  async function setCheckedOn(
    device: Device,
    meal: MealRef,
    label: string,
    checked: boolean,
  ) {
    const line = await lineFor(device, meal, label);
    await device.store.shopping.setChecked(line, checked);
  }

  /** The line of an article, for one meal only. */
  async function lineFor(device: Device, meal: MealRef, label: string) {
    const line = await lineOf(device, label);
    const sources = line.sources.filter(
      (source) =>
        source.kind !== "manual" &&
        source.date === meal.date &&
        source.slot === meal.slot,
    );
    expect(sources).toHaveLength(1);
    return { ...line, sources };
  }

  /** Both send what they did offline, in this order. */
  async function meet(order: (typeof ORDERS)[number]) {
    for (const device of order === "A first" ? [a, b] : [b, a]) {
      await device.sync();
    }
    await converge();
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  }

  async function onBoth(check: (device: Device) => Promise<void>) {
    await check(a);
    await check(b);
  }

  it("moved, swapped and undone, it is the same on the other device, the state of the list included", async () => {
    await planned();
    const move = await a.store.meals.move(THURSDAY, FRIDAY);
    await converge();
    await onBoth(async (device) => {
      expect(await week(device)).toEqual({
        thursday: ["Soupe"],
        friday: ["Gratin", "Pain"],
        saturday: [],
      });
      expect(await lineOf(device, "Crème")).toMatchObject({ checked: true });
      expect(await countConflicts(device.db)).toBe(0);
    });

    await a.store.meals.undoMove(move!);
    await converge();
    await onBoth(async (device) => {
      expect(await week(device)).toEqual({
        thursday: ["Gratin", "Pain"],
        friday: ["Soupe"],
        saturday: [],
      });
      expect(await lineOf(device, "Crème")).toMatchObject({ checked: true });
      expect(await countConflicts(device.db)).toBe(0);
    });
  });

  it("gives the order of addition of the first meal back after « Annuler »", async () => {
    const { tart } = await planned();
    await a.store.meals.addDishes(SATURDAY, [tart]);
    await converge();
    const labels = async (device: Device) =>
      selectShoppingList(await readSnapshot(device.db), WEEK)
        .lines.filter((line) => !line.checked)
        .sort((one, other) => one.addedRank - other.addedRank)
        .map((line) => line.label);
    expect(await labels(b)).toEqual(["Sel", "Soupe", "Tarte"]);

    const move = await a.store.meals.move(THURSDAY, FRIDAY);
    await converge();
    // Two new rows: at the end, the meal moved first.
    expect(await labels(a)).toEqual(["Tarte", "Sel", "Soupe"]);
    expect(await labels(b)).toEqual(["Tarte", "Sel", "Soupe"]);
    await a.store.meals.undoMove(move!);
    await converge();
    expect(await labels(b)).toEqual(["Sel", "Soupe", "Tarte"]);
  });

  describe.each(ORDERS)("offline on both, %s", (order) => {
    it("to two slots: the dishes are in both, the text is to be sorted", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      await onBoth(async (device) => {
        const { thursday, friday, saturday } = await week(device);
        expect(thursday).toEqual(["Soupe"]);
        expect(friday).toContain("Gratin");
        expect(saturday).toContain("Gratin");
        // One version in each meal: the one in place, and the copy.
        expect(friday).toContain("Pain");
        expect(saturday).toContain("Pain");
        expect(await listConflicts(device.db)).toMatchObject([
          { table: "mealNotes", kind: "edit" },
        ]);
        expect(await lineOf(device, "Crème")).toMatchObject({ checked: true });
      });
    });

    it("to the same slot, or the same swap: once, with nothing to sort", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, FRIDAY);
      await b.store.meals.move(FRIDAY, THURSDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await week(device)).toEqual({
          thursday: ["Soupe"],
          friday: ["Gratin", "Pain"],
          saturday: [],
        });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("two meals to the same free slot: both are there", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.move(FRIDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await week(device)).toEqual({
          thursday: [],
          friday: [],
          saturday: ["Gratin", "Pain", "Soupe"],
        });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("while the other adds a dish: it stays where it was added", async () => {
      const { tart } = await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.addDishes(THURSDAY, [tart]);
      await b.store.meals.addDishes(SATURDAY, [tart]);
      await meet(order);
      await onBoth(async (device) => {
        expect(await week(device)).toEqual({
          thursday: ["Tarte"],
          friday: ["Soupe"],
          saturday: ["Gratin", "Pain", "Tarte"],
        });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("known limit: while the other takes the dish out, it stays, in its new meal, without a mention", async () => {
      const { gratin } = await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.removeDish(THURSDAY, gratin);
      await meet(order);
      await onBoth(async (device) => {
        expect(await shown(device, SATURDAY)).toEqual(["Gratin", "Pain"]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("while the other is at the shop: what it does on the articles follows the meal", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, FRIDAY);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await b.store.shopping.setChecked(await lineOf(b, "Crème"), false);
      await b.store.shopping.setChecked(await lineOf(b, "Soupe"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
        expect(await lineOf(device, "Crème")).toMatchObject({ checked: false });
        expect(await lineOf(device, "Soupe")).toMatchObject({ checked: true });
        expect((await lineOf(device, "Sel")).sources).toMatchObject([FRIDAY]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    // Each gesture counts, not only the first on an article nobody touched.
    it.each(["one push", "two pushes"])(
      "several gestures of the other on the same article, in %s",
      async (pushes) => {
        const market = await a.store.stores.create({ label: "Marché" });
        await planned();
        await a.store.meals.move(THURSDAY, FRIDAY);
        const gestures = [
          async () =>
            b.store.shopping.setChecked(await lineOf(b, "Soupe"), true),
          async () =>
            b.store.shopping.moveToStore(await lineOf(b, "Sel"), market),
          async () => b.store.shopping.setChecked(await lineOf(b, "Sel"), true),
          async () =>
            b.store.shopping.setChecked(await lineOf(b, "Soupe"), false),
        ];
        if (order === "A first") await a.sync();
        for (const [index, gesture] of gestures.entries()) {
          b.time = at(`09:3${index}`);
          await gesture();
          // Sent without the answer to the pull: B still knows of no move.
          if (pushes === "two pushes" && index === 1) {
            await b.syncAndLoseAnswer();
          }
        }
        await meet(order);
        await onBoth(async (device) => {
          expect(await lineOf(device, "Sel")).toMatchObject({
            checked: true,
            storeId: market,
          });
          expect(await lineOf(device, "Soupe")).toMatchObject({
            checked: false,
          });
          expect(await countConflicts(device.db)).toBe(0);
        });
      },
    );

    it.each(["with the move", "before it"])(
      "two stores chosen, one by whoever moves the meal, sent %s: one conflict, that sorts the article of the new meal",
      async (sent) => {
        const market = await a.store.stores.create({ label: "Marché" });
        const grocer = await a.store.stores.create({ label: "Primeur" });
        await planned();
        await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
        await b.store.shopping.moveToStore(await lineOf(b, "Sel"), grocer);
        if (sent === "before it" && order === "A first") await a.sync();
        a.time = at("10:01");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);

        const first = order === "A first" ? market : grocer;
        const second = order === "A first" ? grocer : market;
        await onBoth(async (device) => {
          expect(await lineOf(device, "Sel")).toMatchObject({ storeId: first });
          expect(await countConflicts(device.db)).toBe(1);
        });
        const [conflict] = await listConflicts(b.db);
        await resolveConflict(
          b.db,
          { table: "shoppingItems", rowId: conflict.row.id },
          "keepOther",
          { today: WEEK },
        );
        await converge();
        await onBoth(async (device) => {
          const line = await lineOf(device, "Sel");
          expect(line).toMatchObject({ storeId: second });
          expect(line.sources).toMatchObject([FRIDAY]);
          expect(await countConflicts(device.db)).toBe(0);
        });
      },
    );

    it("an older gesture against one done then undone before the move: the latest wins", async () => {
      await planned();
      await b.store.shopping.removeLine(await lineOf(b, "Sel"));
      b.time = at("09:31");
      await b.store.shopping.setChecked(await lineOf(b, "Soupe"), true);
      a.time = at("09:50");
      const removed = await a.store.shopping.removeLine(await lineOf(a, "Sel"));
      await a.store.shopping.setChecked(await lineOf(a, "Soupe"), true);
      a.time = at("09:51");
      await a.store.shopping.restoreLine(removed);
      await a.store.shopping.setChecked(await lineOf(a, "Soupe"), false);
      a.time = at("10:00");
      await a.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: false });
        expect(await lineOf(device, "Soupe")).toMatchObject({ checked: false });
      });
    });

    it("moved, undone and moved again: what the first move carried contests nothing", async () => {
      const market = await a.store.stores.create({ label: "Marché" });
      const grocer = await a.store.stores.create({ label: "Primeur" });
      await planned();
      await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
      const move = await a.store.meals.move(THURSDAY, FRIDAY);
      await converge();
      a.time = at("10:01");
      await a.store.meals.undoMove(move!);
      await converge();
      a.time = at("10:02");
      await a.store.meals.move(THURSDAY, FRIDAY);
      await b.store.shopping.moveToStore(await lineOf(b, "Sel"), grocer);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({ storeId: grocer });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("moved, undone and moved again offline: the store of the other is no conflict, and its last gesture counts", async () => {
      const market = await a.store.stores.create({ label: "Marché" });
      const grocer = await a.store.stores.create({ label: "Primeur" });
      await planned();
      await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
      await converge();
      const move = await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:01");
      await a.store.meals.undoMove(move!);
      a.time = at("10:02");
      await a.store.meals.move(THURSDAY, FRIDAY);
      await b.store.shopping.moveToStore(await lineOf(b, "Sel"), grocer);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({
          storeId: grocer,
          checked: true,
        });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("to a meal where the dish already was, while the other takes it out of there: it stays, flagged", async () => {
      const { gratin } = await planned();
      await a.store.meals.addDishes(FRIDAY, [gratin]);
      await a.sync();
      await a.store.meals.removeDish(FRIDAY, gratin);
      await b.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await shown(device, FRIDAY)).toContain("Gratin");
        expect(await shown(device, THURSDAY)).not.toContain("Gratin");
        expect(await listConflicts(device.db)).toMatchObject([
          { table: "mealDishes", kind: "delete" },
        ]);
      });
    });

    it("a dish found in the new meal can be taken out of it afterwards, with nothing to sort", async () => {
      const { gratin } = await planned();
      await a.store.meals.addDishes(FRIDAY, [gratin]);
      await a.sync();
      await b.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      await a.store.meals.removeDish(FRIDAY, gratin);
      await converge();
      await onBoth(async (device) => {
        expect(await shown(device, FRIDAY)).not.toContain("Gratin");
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("a note moved by one: corrected by the other, it is both; the other writes one where it goes, both are there", async () => {
      await planned();
      const id = await a.store.meals.addRemark(THURSDAY, "6 personnes");
      await converge();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.changeRemark(id, "8 personnes");
      await b.store.meals.addRemark(SATURDAY, "Sans gluten");
      await meet(order);
      await onBoth(async (device) => {
        expect(await notesOf(device, THURSDAY)).toEqual([]);
        expect(await notesOf(device, SATURDAY)).toEqual([
          "8 personnes",
          "Sans gluten",
        ]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("a note moved to two meals, then sorted: one meal, whole", async () => {
      await planned();
      const id = await a.store.meals.addRemark(THURSDAY, "6 personnes");
      await converge();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.move(THURSDAY, { ...FRIDAY, slot: "lunch" });
      await meet(order);
      const conflict = (await listConflicts(a.db)).find(
        ({ table }) => table === "mealRemarks",
      )!;
      await resolveConflict(
        a.db,
        { table: "mealRemarks", rowId: conflict.row.id },
        "keepOther",
        { today: WEEK },
      );
      await converge();
      await onBoth(async (device) => {
        expect(await device.db.mealRemarks.get(id)).toMatchObject(
          order === "A first" ? { ...FRIDAY, slot: "lunch" } : SATURDAY,
        );
      });
    });

    it("a note corrected on both and moved by one: keeping the other text does not bring it back to its first meal", async () => {
      await planned();
      const id = await a.store.meals.addRemark(THURSDAY, "4 personnes");
      await converge();
      const mover = order === "A first" ? a : b;
      const other = mover === a ? b : a;
      await mover.store.meals.changeRemark(id, "6 personnes");
      await other.store.meals.changeRemark(id, "8 personnes");
      await mover.sync();
      await other.sync();
      await mover.store.meals.move(THURSDAY, SATURDAY);
      await converge();
      const [conflict] = await listConflicts(other.db);
      await resolveConflict(
        other.db,
        { table: "mealRemarks", rowId: conflict.row.id },
        "keepOther",
        { today: WEEK },
      );
      await converge();
      await onBoth(async (device) => {
        expect(await notesOf(device, THURSDAY)).toEqual([]);
        expect(await notesOf(device, SATURDAY)).toEqual(["8 personnes"]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("the dish taken out and planned again by the other: in both meals, with what was bought", async () => {
      const { gratin } = await planned();
      await a.store.meals.removeDish(THURSDAY, gratin);
      a.time = at("10:01");
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      await b.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        const cream = await lineOf(device, "Crème");
        expect(await shown(device, THURSDAY)).toContain("Gratin");
        expect(await shown(device, SATURDAY)).toContain("Gratin");
        // Known limit: bought once, it counts for the two meals.
        expect(
          cream.sources.map((source) => [
            source.kind === "manual" ? null : source.date,
            source.checked,
          ]),
        ).toEqual([
          [THURSDAY.date, true],
          [SATURDAY.date, true],
        ]);
      });
    });

    /** What one meal shows of « Sel », by day: its store, taken or not. */
    async function saltByDay(device: Device) {
      const found = selectShoppingList(
        await readSnapshot(device.db),
        WEEK,
      ).lines.filter(({ label }) => label === "Sel");
      return Object.fromEntries(
        found.flatMap((line) =>
          line.sources.flatMap((source) =>
            source.kind === "manual"
              ? []
              : [
                  [
                    source.date,
                    { storeId: line.storeId, checked: source.checked },
                  ] as const,
                ],
          ),
        ),
      );
    }

    describe("two meals that share a dish, each moved by a day", () => {
      async function shifted(
        gesture: (salt: Awaited<ReturnType<typeof lineOf>>) => Promise<void>,
      ) {
        const { gratin } = await planned();
        await a.store.meals.addDishes(FRIDAY, [gratin]);
        await converge();
        await gesture(await lineOf(b, "Sel"));
        await a.store.meals.move(FRIDAY, SATURDAY);
        a.time = at("10:01");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
      }

      it("bought by the other: bought for both", async () => {
        await shifted((salt) => b.store.shopping.setChecked(salt, true));
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toMatchObject({
            [FRIDAY.date]: { checked: true },
            [SATURDAY.date]: { checked: true },
          });
        });
      });

      it("put in another store by the other: there for both", async () => {
        const market = await a.store.stores.create({ label: "Marché" });
        await shifted((salt) => b.store.shopping.moveToStore(salt, market));
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toMatchObject({
            [FRIDAY.date]: { storeId: market },
            [SATURDAY.date]: { storeId: market },
          });
          expect(await countConflicts(device.db)).toBe(0);
        });
      });

      it("taken out of the list by the other: out for both", async () => {
        await shifted(async (salt) => {
          await b.store.shopping.removeLine(salt);
        });
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toEqual({});
        });
      });
    });

    it.each(["taken out again", "left there"])(
      "the dish planned again in its first meal, then %s: a purchase follows the meal",
      async (then) => {
        const { gratin } = await planned();
        // Checked then unchecked once: its state row exists everywhere.
        await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
        await a.store.shopping.setChecked(await lineOf(a, "Sel"), false);
        await converge();
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:11");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        a.time = at("10:12");
        if (then === "taken out again") {
          await a.store.meals.removeDish(THURSDAY, gratin);
        }
        b.time = at("10:05");
        await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
        await meet(order);
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toMatchObject({
            [FRIDAY.date]: { checked: true },
          });
        });
      },
    );

    describe("the dish planned again in its first meal by both, without knowing of each other (ticket #180)", () => {
      /** A moves the meal, and plans the gratin again in its place. */
      async function movedAndPlannedAgain(gratin: string) {
        a.time = at("10:05");
        await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:06");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
      }

      async function boughtByDay(device: Device, label: string) {
        const line = await lineOf(device, label);
        return Object.fromEntries(
          line.sources.flatMap((source) =>
            source.kind === "manual" ? [] : [[source.date, source.checked]],
          ),
        );
      }

      it("the meal moved by both, then an article to buy for the dish planned again: still bought for the meal that left", async () => {
        const { gratin } = await planned();
        await movedAndPlannedAgain(gratin);
        b.time = at("10:07");
        await b.store.meals.move(THURSDAY, FRIDAY);
        b.time = at("10:08");
        await b.store.meals.addDishes(THURSDAY, [gratin]);
        b.time = at("10:09");
        const cream = await lineOf(b, "Crème");
        await b.store.shopping.setChecked(
          {
            ...cream,
            sources: cream.sources.filter(
              (source) =>
                source.kind !== "manual" && source.date === THURSDAY.date,
            ),
          },
          false,
        );
        await meet(order);
        await onBoth(async (device) => {
          expect(await boughtByDay(device, "Crème")).toEqual({
            [THURSDAY.date]: false,
            [FRIDAY.date]: true,
          });
        });
      });

      it("the dish taken out and planned again by the other, then an article bought for it: not bought for the meal that left", async () => {
        const { gratin } = await planned();
        await movedAndPlannedAgain(gratin);
        b.time = at("10:07");
        await b.store.meals.removeDish(THURSDAY, gratin);
        b.time = at("10:08");
        await b.store.meals.addDishes(THURSDAY, [gratin]);
        b.time = at("10:09");
        await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
        await meet(order);
        await onBoth(async (device) => {
          expect(await boughtByDay(device, "Sel")).toEqual({
            [THURSDAY.date]: true,
            [FRIDAY.date]: false,
          });
          expect(await boughtByDay(device, "Crème")).toMatchObject({
            [FRIDAY.date]: true,
          });
        });
      });
    });

    it("known limit: the meal moved and the dish planned again in its place, a purchase made meanwhile counts for both", async () => {
      const { gratin } = await planned();
      await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
      await converge();
      a.time = at("10:10");
      await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:11");
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      b.time = at("10:05");
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toMatchObject({
          [THURSDAY.date]: { checked: true },
          [FRIDAY.date]: { checked: true },
        });
      });
    });

    it("a purchase undone by the other before the meal moved, and the dish planned again: it stays undone", async () => {
      const { gratin } = await planned();
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      a.time = at("10:06");
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
      a.time = at("10:07");
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), false);
      a.time = at("10:10");
      await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:11");
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toMatchObject({
          [THURSDAY.date]: { checked: false },
          [FRIDAY.date]: { checked: false },
        });
      });
    });

    it("bought, then taken out of the first meal, by the same one: the purchase still follows the meal", async () => {
      const { gratin } = await planned();
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
      a.time = at("10:01");
      await a.store.meals.removeDish(THURSDAY, gratin);
      await b.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toMatchObject({
          [SATURDAY.date]: { checked: true },
        });
      });
    });

    it.each([
      [FRIDAY, SATURDAY],
      [SATURDAY, FRIDAY],
    ])(
      "two versions of a text and of a note to sort, in two meals that one of them swaps: each goes where it was sent (from %o)",
      async (from, to) => {
        const { text } = await planned();
        const note = await a.store.meals.addRemark(THURSDAY, "6 personnes");
        await converge();
        await a.store.meals.move(THURSDAY, FRIDAY);
        await b.store.meals.move(THURSDAY, SATURDAY);
        await a.sync();
        await converge();
        a.time = at("10:10");
        await a.store.shopping.addItem({ label: "Pile", storeId: null });
        b.time = at("10:11");
        const move = await b.store.meals.move(from, to);
        await meet(order);
        const places = async (original: MealRef, copy: MealRef) =>
          onBoth(async (device) => {
            for (const [table, id] of [
              ["mealNotes", text],
              ["mealRemarks", note],
            ] as const) {
              const rows = await device.db[table].toArray();
              expect(rows.find((row) => row.id === id)).toMatchObject(original);
              expect(rows.find((row) => row.conflictOf === id)).toMatchObject(
                copy,
              );
            }
          });
        await places(SATURDAY, FRIDAY);
        b.time = at("10:12");
        await b.store.meals.undoMove(move!);
        await meet(order);
        await places(FRIDAY, SATURDAY);
      },
    );

    it("moved away and back, then elsewhere: a purchase follows to the end", async () => {
      await planned();
      const move = await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:01");
      await a.store.meals.undoMove(move!);
      a.time = at("10:02");
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toEqual({
          [SATURDAY.date]: { storeId: null, checked: true },
        });
      });
    });

    it("a dish taken out, put back by « Annuler », then moved: a purchase follows", async () => {
      const { gratin } = await planned();
      await a.store.meals.removeDish(THURSDAY, gratin);
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toMatchObject({
          [SATURDAY.date]: { checked: true },
        });
      });
    });

    it.each(["by « Annuler »", "by hand"])(
      "a meal moved back %s where the article had another mark: a purchase made before wins",
      async (how) => {
        await planned();
        await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
        a.time = at("10:01");
        await a.store.shopping.setChecked(await lineOf(a, "Sel"), false);
        a.time = at("10:02");
        const move = await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:03");
        await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
        await converge();
        b.time = at("10:10");
        await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
        a.time = at("10:20");
        if (how === "by hand") {
          // Its other dish stays: only the meal of the gratin comes back.
          await a.store.meals.move(FRIDAY, THURSDAY);
        } else {
          await a.store.meals.undoMove(move!);
        }
        await meet(order);
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toEqual({
            [THURSDAY.date]: { storeId: null, checked: true },
          });
        });
      },
    );

    it("moved back to a meal where it had been bought, then taken out: a purchase made before wins", async () => {
      const { gratin } = await planned();
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
      a.time = at("10:01");
      await a.store.meals.removeDish(THURSDAY, gratin);
      a.time = at("10:02");
      await a.store.meals.addDishes(SATURDAY, [gratin]);
      await converge();
      b.time = at("10:10");
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      a.time = at("10:20");
      await a.store.meals.move(SATURDAY, THURSDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toMatchObject({
          [THURSDAY.date]: { checked: true },
        });
      });
    });

    it("a purchase counts for one meal, when the other planned the dish in a second one and moved it", async () => {
      const { gratin } = await planned();
      await a.store.meals.addDishes(FRIDAY, [gratin]);
      a.time = at("10:01");
      await a.store.meals.move(FRIDAY, SATURDAY);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      b.time = at("09:31");
      await b.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      await onBoth(async (device) => {
        const salt = await lineOf(device, "Sel");
        expect(
          salt.sources.map((source) => [
            source.kind === "manual" ? null : source.date,
            source.checked,
          ]),
        ).toEqual([
          [FRIDAY.date, true],
          [SATURDAY.date, false],
        ]);
      });
    });

    it.each(["in one push", "with the answer lost in between"])(
      "a text and a note corrected on both, then their meal moved, %s: both versions are in the new meal",
      async (sent) => {
        const { text } = await planned();
        const note = await a.store.meals.addRemark(THURSDAY, "4 personnes");
        await converge();
        await a.store.meals.renameNote(text, "Baguette");
        await a.store.meals.changeRemark(note, "6 personnes");
        await b.store.meals.renameNote(text, "Brioche");
        await b.store.meals.changeRemark(note, "8 personnes");
        if (sent !== "in one push") {
          if (order === "A first") await a.sync();
          await b.syncAndLoseAnswer();
        }
        b.time = at("09:31");
        await b.store.meals.move(THURSDAY, SATURDAY);
        await meet(order);
        await onBoth(async (device) => {
          for (const table of ["mealNotes", "mealRemarks"] as const) {
            const rows = (await device.db[table].toArray()).filter(
              (row) => row.deletedAt === null,
            );
            expect(rows).toHaveLength(2);
            for (const row of rows) expect(row).toMatchObject(SATURDAY);
          }
          expect(await countConflicts(device.db)).toBe(2);
        });
      },
    );

    it("a note written on both, then its meal moved by one: both versions are in the new meal", async () => {
      await planned();
      await a.store.meals.addRemark(THURSDAY, "6 personnes");
      await b.store.meals.addRemark(THURSDAY, "8 personnes");
      b.time = at("09:31");
      await b.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        const rows = await device.db.mealRemarks.toArray();
        expect(rows).toHaveLength(2);
        for (const row of rows) expect(row).toMatchObject(SATURDAY);
        expect(await countConflicts(device.db)).toBe(1);
      });
    });

    it("the same note written on both, then its meal moved by one: one note, in the new meal", async () => {
      await planned();
      await a.store.meals.addRemark(THURSDAY, "6 personnes");
      await b.store.meals.addRemark(THURSDAY, "6 personnes");
      b.time = at("09:31");
      await b.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await notesOf(device, THURSDAY)).toEqual([]);
        expect(await notesOf(device, SATURDAY)).toEqual(["6 personnes"]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("a store chosen in a meal the dish then left by « Annuler »: still a choice against that of the other", async () => {
      const market = await a.store.stores.create({ label: "Marché" });
      const grocer = await a.store.stores.create({ label: "Primeur" });
      await planned();
      await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
      await b.store.meals.move(THURSDAY, FRIDAY);
      b.time = at("09:31");
      const move = await b.store.meals.move(FRIDAY, SATURDAY);
      b.time = at("09:32");
      await b.store.shopping.moveToStore(await lineOf(b, "Sel"), grocer);
      b.time = at("09:33");
      await b.store.meals.undoMove(move!);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({
          storeId: order === "A first" ? market : grocer,
        });
        const kept = (await listConflicts(device.db)).map(
          ({ row }) => (row as { storeId: string | null }).storeId,
        );
        expect(new Set(kept)).toEqual(
          new Set([order === "A first" ? grocer : market]),
        );
      });
    });

    it("a text sorted by the other while its meal moves: it stays sorted", async () => {
      const { text } = await planned();
      await a.store.meals.renameNote(text, "Baguette");
      await b.store.meals.renameNote(text, "Brioche");
      await a.sync();
      await converge();
      const [conflict] = await listConflicts(b.db);
      await resolveConflict(
        b.db,
        { table: "mealNotes", rowId: conflict.row.id },
        "keepOther",
        { today: WEEK },
      );
      await a.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await week(device)).toEqual({
          thursday: [],
          friday: ["Soupe"],
          saturday: ["Brioche", "Gratin"],
        });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("moved twice in a row while the other checks: it follows to the end", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:01");
      await a.store.meals.move(FRIDAY, SATURDAY);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await week(device)).toEqual({
          thursday: ["Soupe"],
          friday: [],
          saturday: ["Gratin", "Pain"],
        });
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
      });
    });

    const TO_BUY = { checked: false, notUrgent: false, removed: false };
    /** What « Sel » is for one meal, taken out of the list included. */
    async function stateOn(device: Device, { date, slot }: MealRef) {
      const [salt] = (await device.db.dishIngredients.toArray()).filter(
        (row) => row.label === "Sel",
      );
      const [dish] = (await device.db.mealDishes.toArray()).filter(
        (row) =>
          row.date === date &&
          row.slot === slot &&
          row.dishId === salt!.dishId &&
          !row.deletedAt,
      );
      const row = await device.db.shoppingItems.get(
        plannedShoppingItemId(dish!.id, salt!.id),
      );
      return {
        checked: row?.checked ?? false,
        notUrgent: isNotUrgent(row),
        removed: isRemoved(row),
      };
    }
    /** What the phone in the shop does to « Sel », for one meal. */
    type Act = (device: Device, meal: MealRef) => Promise<void>;
    const GESTURES: [string, Act, typeof TO_BUY][] = [
      [
        "a check",
        (device, meal) => setCheckedOn(device, meal, "Sel", true),
        { ...TO_BUY, checked: true },
      ],
      [
        "a check then taken back, then made again",
        async (device, meal) => {
          await setCheckedOn(device, meal, "Sel", true);
          await setCheckedOn(device, meal, "Sel", false);
          await setCheckedOn(device, meal, "Sel", true);
        },
        { ...TO_BUY, checked: true },
      ],
      [
        "« pas urgent »",
        async (device, meal) =>
          device.store.shopping.setNotUrgent(
            await lineFor(device, meal, "Sel"),
            true,
          ),
        { ...TO_BUY, notUrgent: true },
      ],
      [
        "an article taken out of the list",
        async (device, meal) => {
          await device.store.shopping.removeLine(
            await lineFor(device, meal, "Sel"),
          );
        },
        { ...TO_BUY, removed: true },
      ],
    ];

    describe("moved where its article had been checked, then unchecked by the move, later than the check of the other", () => {
      /** Thursday and Friday; bought for Friday, then taken out of it. */
      async function boughtOnFriday() {
        const { gratin } = await planned();
        await a.store.meals.addDishes(FRIDAY, [gratin]);
        await converge();
        a.time = at("10:10");
        await setCheckedOn(a, FRIDAY, "Sel", true);
        a.time = at("10:11");
        await a.store.meals.removeDish(FRIDAY, gratin);
      }

      it.each(GESTURES)("%s follows the meal", async (_, act, shownAs) => {
        await boughtOnFriday();
        b.time = at("10:05");
        await act(b, THURSDAY);
        a.time = at("10:12");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
        await onBoth(async (device) => {
          expect(await stateOn(device, FRIDAY)).toEqual(shownAs);
        });
      });

      it("a later gesture of the one that moves is there after the move, though the article showed the same", async () => {
        const { gratin } = await planned();
        await a.store.meals.addDishes(FRIDAY, [gratin]);
        await setCheckedOn(a, FRIDAY, "Sel", true);
        await a.store.meals.removeDish(FRIDAY, gratin);
        await converge();
        a.time = at("10:01");
        const move = await a.store.meals.move(THURSDAY, FRIDAY);
        await converge();
        // B, in the shop, on the meal of Friday; A too, at home, then back.
        b.time = at("10:05");
        await setCheckedOn(b, FRIDAY, "Sel", true);
        a.time = at("10:06");
        await a.store.meals.undoMove(move!);
        a.time = at("10:07");
        await setCheckedOn(a, THURSDAY, "Sel", true);
        await setCheckedOn(a, THURSDAY, "Sel", false);
        a.time = at("10:08");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
        await onBoth(async (device) => {
          expect(await stateOn(device, FRIDAY)).toEqual(TO_BUY);
        });
      });

      describe.each(["by « Annuler »", "by hand"])("moved back %s", (how) => {
        it.each(GESTURES)("%s stays with the meal", async (_, act, shownAs) => {
          await boughtOnFriday();
          b.time = at("10:05");
          await act(b, THURSDAY);
          a.time = at("10:12");
          const move = await a.store.meals.move(THURSDAY, FRIDAY);
          a.time = at("10:13");
          if (how === "by hand") await a.store.meals.move(FRIDAY, THURSDAY);
          else await a.store.meals.undoMove(move!);
          await meet(order);
          await onBoth(async (device) => {
            expect(await stateOn(device, THURSDAY)).toEqual(shownAs);
          });
        });
      });

      it.each(GESTURES)(
        "moved on, and the dish of another day in the slot it went through: %s is for the first only",
        async (_, act, shownAs) => {
          const { gratin } = await planned();
          const sunday: MealRef = { date: "2026-12-27", slot: "lunch" };
          await a.store.meals.addDishes(SATURDAY, [gratin]);
          await setCheckedOn(a, SATURDAY, "Sel", true);
          await converge();
          b.time = at("10:05");
          await act(b, THURSDAY);
          if (order === "B first") await b.sync();
          for (const [time, from, to] of [
            ["10:10", THURSDAY, FRIDAY],
            ["10:11", FRIDAY, sunday],
            ["10:12", SATURDAY, FRIDAY],
          ] as const) {
            a.time = at(time);
            await a.store.meals.move(from, to);
            await a.sync();
          }
          await converge();
          await onBoth(async (device) => {
            expect(await stateOn(device, sunday)).toEqual(shownAs);
            expect(await stateOn(device, FRIDAY)).toEqual({
              ...TO_BUY,
              checked: true,
            });
          });
        },
      );

      it.each(GESTURES)(
        "taken out of the slot it was moved to, and the dish of another day there: %s changes nothing of it",
        async (_, act) => {
          const { gratin } = await planned();
          await a.store.meals.addDishes(SATURDAY, [gratin]);
          await setCheckedOn(a, SATURDAY, "Sel", true);
          await converge();
          b.time = at("10:20");
          await act(b, THURSDAY);
          a.time = at("10:10");
          await a.store.meals.move(THURSDAY, FRIDAY);
          a.time = at("10:11");
          await a.store.meals.removeDish(FRIDAY, gratin);
          a.time = at("10:12");
          await a.store.meals.move(SATURDAY, FRIDAY);
          await meet(order);
          await onBoth(async (device) => {
            expect(await stateOn(device, FRIDAY)).toMatchObject({
              checked: true,
            });
          });
        },
      );

      describe.each(["to a third slot", "to the first slot"])(
        "taken out of the slot it was moved to, the dish of another day there, then on %s",
        (where) => {
          it.each(GESTURES)("%s changes nothing of it", async (_, act) => {
            const { gratin } = await planned();
            await a.store.meals.addDishes(SATURDAY, [gratin]);
            await setCheckedOn(a, SATURDAY, "Sel", true);
            await converge();
            const last: MealRef =
              where === "to the first slot"
                ? THURSDAY
                : { date: "2026-12-27", slot: "lunch" };
            b.time = at("10:20");
            await act(b, THURSDAY);
            a.time = at("10:10");
            await a.store.meals.move(THURSDAY, FRIDAY);
            a.time = at("10:11");
            await a.store.meals.removeDish(FRIDAY, gratin);
            a.time = at("10:12");
            await a.store.meals.move(SATURDAY, FRIDAY);
            a.time = at("10:13");
            await a.store.meals.move(FRIDAY, last);
            await meet(order);
            await onBoth(async (device) => {
              expect(await stateOn(device, last)).toMatchObject({
                checked: true,
              });
            });
          });
        },
      );

      describe("moved several times through the same slots", () => {
        /** To Friday, Saturday, Friday, Saturday, then Friday again. */
        async function hesitate(onSaturday: () => Promise<void>) {
          for (const [time, from, to] of [
            ["10:11", THURSDAY, FRIDAY],
            ["10:12", FRIDAY, SATURDAY],
            ["10:13", SATURDAY, FRIDAY],
            ["10:14", FRIDAY, SATURDAY],
          ] as const) {
            a.time = at(time);
            await a.store.meals.move(from, to);
          }
          await onSaturday();
          a.time = at("10:20");
          await a.store.meals.move(SATURDAY, FRIDAY);
        }

        it.each(GESTURES)(
          "%s, then the article bought by the one that moves: it stays bought",
          async (_, act) => {
            await planned();
            b.time = at("10:05");
            await act(b, THURSDAY);
            await hesitate(async () => {
              a.time = at("10:15");
              await setCheckedOn(a, SATURDAY, "Sel", true);
            });
            await meet(order);
            await onBoth(async (device) => {
              expect(await stateOn(device, FRIDAY)).toEqual({
                ...TO_BUY,
                checked: true,
              });
            });
          },
        );

        it("bought then taken back by the one that moves, later than the check of the other: to buy", async () => {
          await planned();
          b.time = at("10:05");
          await setCheckedOn(b, THURSDAY, "Sel", true);
          await hesitate(async () => {
            a.time = at("10:15");
            await setCheckedOn(a, SATURDAY, "Sel", true);
            a.time = at("10:16");
            await setCheckedOn(a, SATURDAY, "Sel", false);
          });
          await meet(order);
          await onBoth(async (device) => {
            expect(await stateOn(device, FRIDAY)).toEqual(TO_BUY);
          });
        });
      });

      it("unchecked there before, and nothing written by the move: the check follows too", async () => {
        const { gratin } = await planned();
        await a.store.meals.addDishes(FRIDAY, [gratin]);
        await converge();
        a.time = at("10:10");
        await setCheckedOn(a, FRIDAY, "Sel", true);
        await setCheckedOn(a, FRIDAY, "Sel", false);
        await a.store.meals.removeDish(FRIDAY, gratin);
        b.time = at("10:05");
        await setCheckedOn(b, THURSDAY, "Sel", true);
        a.time = at("10:12");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toMatchObject({
            [FRIDAY.date]: { checked: true },
          });
        });
      });

      it("a check of an article « pas urgent » before the move: bought, and no longer « pas urgent »", async () => {
        await planned();
        a.time = at("10:01");
        await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
        await converge();
        await boughtAgainOnFriday();
        b.time = at("10:05");
        await setCheckedOn(b, THURSDAY, "Sel", true);
        a.time = at("10:12");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
        await onBoth(async (device) => {
          const line = await lineOf(device, "Sel");
          expect(line).toMatchObject({ checked: true, notUrgent: false });
        });
      });

      /** The same as `boughtOnFriday`, once the meals are planned. */
      async function boughtAgainOnFriday() {
        const [gratin] = (await a.db.dishes.toArray()).filter(
          (dish) => dish.name === "Gratin",
        );
        await a.store.meals.addDishes(FRIDAY, [gratin!.id]);
        await converge();
        a.time = at("10:10");
        await setCheckedOn(a, FRIDAY, "Sel", true);
        a.time = at("10:11");
        await a.store.meals.removeDish(FRIDAY, gratin!.id);
      }

      it.each(["at arrival", "in a meal it went through"])(
        "unchecked by the other once moved, %s, later than the check: the latest gesture wins",
        async (where) => {
          await boughtOnFriday();
          b.time = at("10:05");
          await setCheckedOn(b, THURSDAY, "Sel", true);
          a.time = at("10:12");
          if (where === "at arrival") {
            await a.store.meals.move(THURSDAY, FRIDAY);
          } else {
            await a.store.meals.move(THURSDAY, SATURDAY);
          }
          a.time = at("10:13");
          await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
          a.time = at("10:14");
          await a.store.shopping.setChecked(await lineOf(a, "Sel"), false);
          if (where !== "at arrival") {
            a.time = at("10:15");
            await a.store.meals.move(SATURDAY, FRIDAY);
          }
          await meet(order);
          await onBoth(async (device) => {
            expect(await saltByDay(device)).toMatchObject({
              [FRIDAY.date]: { checked: false },
            });
          });
        },
      );
    });

    describe("the dish planned again in its first meal, then the move undone", () => {
      describe.each(["offline", "received before « Annuler »"])("%s", (how) => {
        it.each(GESTURES)(
          "%s, for the meal that comes back, is kept",
          async (_, act, shownAs) => {
            const { gratin } = await planned();
            const move = await a.store.meals.move(THURSDAY, FRIDAY);
            await converge();
            b.time = at("10:05");
            await act(b, FRIDAY);
            if (how !== "offline") await converge();
            a.time = at("10:06");
            await a.store.meals.addDishes(THURSDAY, [gratin]);
            a.time = at("10:07");
            await a.store.meals.undoMove(move!);
            await meet(order);
            await onBoth(async (device) => {
              expect(await stateOn(device, THURSDAY)).toEqual(shownAs);
              expect(await countConflicts(device.db)).toBe(0);
            });
          },
        );
      });

      it("unchecked for the dish planned again, later than the check: the latest gesture wins", async () => {
        const { gratin } = await planned();
        const move = await a.store.meals.move(THURSDAY, FRIDAY);
        await converge();
        b.time = at("10:05");
        await setCheckedOn(b, FRIDAY, "Sel", true);
        a.time = at("10:06");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await setCheckedOn(a, THURSDAY, "Sel", true);
        a.time = at("10:07");
        await setCheckedOn(a, THURSDAY, "Sel", false);
        a.time = at("10:08");
        await a.store.meals.undoMove(move!);
        await meet(order);
        await onBoth(async (device) => {
          expect(await saltByDay(device)).toMatchObject({
            [THURSDAY.date]: { checked: false },
          });
        });
      });
    });

    describe("the dish planned again in the place of the meal that moved: to buy there (ticket #198)", () => {
      /** What « Sel » is for one meal of both phones. */
      const saltIs = async (meal: MealRef, state: typeof TO_BUY) =>
        onBoth(async (device) => {
          expect(await stateOn(device, meal)).toEqual(state);
          expect(await countConflicts(device.db)).toBe(0);
        });
      const BOUGHT = { ...TO_BUY, checked: true };

      describe.each([
        ["offline", "by the one that moved it"],
        ["the move received", "by the one that moved it"],
        ["the move received", "by the other"],
      ] as const)("%s, %s", (how, who) => {
        /** The meal moved, then its dish planned again on Thursday. */
        async function plannedAgain(before: () => Promise<void>) {
          const { gratin } = await planned();
          await before();
          a.time = at("10:10");
          await a.store.meals.move(THURSDAY, FRIDAY);
          if (how !== "offline") await converge();
          const device = who === "by the other" ? b : a;
          device.time = at("10:11");
          await device.store.meals.addDishes(THURSDAY, [gratin]);
          return { device, gratin };
        }

        it.each(GESTURES)(
          "%s before the move stays with the meal",
          async (_, act, shownAs) => {
            await plannedAgain(() => act(a, THURSDAY));
            await meet(order);
            await saltIs(THURSDAY, TO_BUY);
            await saltIs(FRIDAY, shownAs);
          },
        );

        it.each(GESTURES)(
          "%s after, for the dish planned again, is for it alone",
          async (_, act, shownAs) => {
            const { device } = await plannedAgain(async () => {});
            await converge();
            device.time = at("10:20");
            await act(device, THURSDAY);
            await meet(order);
            await saltIs(THURSDAY, shownAs);
            await saltIs(FRIDAY, TO_BUY);
          },
        );

        it("the store chosen stays", async () => {
          const market = await a.store.stores.create({ label: "Marché" });
          await plannedAgain(async () => {
            await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
            await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
          });
          await meet(order);
          await onBoth(async (device) => {
            expect(await saltByDay(device)).toMatchObject({
              [THURSDAY.date]: { storeId: market, checked: false },
              [FRIDAY.date]: { storeId: market, checked: true },
            });
          });
        });

        it("an answer lost: done once, what is bought next stays", async () => {
          const { device } = await plannedAgain(() =>
            setCheckedOn(a, THURSDAY, "Sel", true),
          );
          await device.syncAndLoseAnswer();
          await device.sync();
          device.time = at("10:20");
          await setCheckedOn(device, THURSDAY, "Sel", true);
          await meet(order);
          await saltIs(THURSDAY, BOUGHT);
        });

        it("taken out, then planned again: it keeps what was bought since", async () => {
          const { device, gratin } = await plannedAgain(async () => {});
          await converge();
          device.time = at("10:20");
          await setCheckedOn(device, THURSDAY, "Sel", true);
          device.time = at("10:21");
          await device.store.meals.removeDish(THURSDAY, gratin);
          device.time = at("10:22");
          await device.store.meals.addDishes(THURSDAY, [gratin]);
          await meet(order);
          await saltIs(THURSDAY, BOUGHT);
        });
      });

      it("a dish without ingredient: to buy again too", async () => {
        const { soup } = await planned();
        a.time = at("10:01");
        await a.store.shopping.setChecked(await lineOf(a, "Soupe"), true);
        await converge();
        a.time = at("10:10");
        await a.store.meals.move(FRIDAY, SATURDAY);
        a.time = at("10:11");
        await a.store.meals.addDishes(FRIDAY, [soup]);
        await meet(order);
        await onBoth(async (device) => {
          const { sources } = await lineOf(device, "Soupe");
          expect(
            sources.map((source) => [
              source.kind !== "manual" && source.date,
              source.checked,
            ]),
          ).toEqual(
            expect.arrayContaining([
              [FRIDAY.date, false],
              [SATURDAY.date, true],
            ]),
          );
          expect(sources).toHaveLength(2);
        });
      });

      it("known limit: bought by the other before, then by the one that moves the meal: for both, whichever sends first", async () => {
        const { gratin } = await planned();
        b.time = at("10:01");
        await setCheckedOn(b, THURSDAY, "Sel", true);
        a.time = at("10:05");
        await setCheckedOn(a, THURSDAY, "Sel", true);
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:11");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await meet(order);
        await saltIs(THURSDAY, BOUGHT);
        await saltIs(FRIDAY, BOUGHT);
      });

      it("known limit: by a phone that had not received the move: it keeps its state", async () => {
        const { gratin } = await planned();
        a.time = at("10:01");
        await setCheckedOn(a, THURSDAY, "Sel", true);
        await converge();
        b.time = at("10:05");
        await b.store.meals.removeDish(THURSDAY, gratin);
        b.time = at("10:06");
        await b.store.meals.addDishes(THURSDAY, [gratin]);
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await meet(order);
        await onBoth(async (device) => {
          expect(await stateOn(device, THURSDAY)).toEqual(BOUGHT);
          expect(await stateOn(device, FRIDAY)).toEqual(BOUGHT);
        });
      });

      describe("known limits: until it has synchronised, the phone still shows the articles of the dish planned again as they were", () => {
        /** « Sel » bought, the meal moved, its dish planned again, offline. */
        async function notSentYet() {
          const { gratin } = await planned();
          await a.store.meals.addDishes(SATURDAY, [gratin]);
          a.time = at("10:01");
          await setCheckedOn(a, THURSDAY, "Sel", true);
          a.time = at("10:10");
          await a.store.meals.move(THURSDAY, FRIDAY);
          a.time = at("10:11");
          await a.store.meals.addDishes(THURSDAY, [gratin]);
          expect(await stateOn(a, THURSDAY)).toEqual(BOUGHT);
          a.time = at("10:20");
          return gratin;
        }

        it("the article bought for every meal at once: to buy again for this one", async () => {
          await notSentYet();
          await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
          await meet(order);
          await saltIs(THURSDAY, TO_BUY);
          await saltIs(FRIDAY, BOUGHT);
          await saltIs(SATURDAY, BOUGHT);
        });

        it("the articles taken cleared from the list: out of it for this meal too", async () => {
          const gratin = await notSentYet();
          // Bought for every meal that is left: only such a line is cleared.
          await a.store.meals.removeDish(SATURDAY, gratin);
          const list = selectShoppingList(await readSnapshot(a.db), WEEK);
          await a.store.shopping.clearTaken(list.lines);
          await meet(order);
          await saltIs(THURSDAY, { ...TO_BUY, removed: true });
        });

        it("the dish moved in its turn: bought where it goes", async () => {
          await notSentYet();
          await a.store.meals.move(THURSDAY, {
            date: SATURDAY.date,
            slot: "dinner",
          });
          await meet(order);
          await saltIs({ date: SATURDAY.date, slot: "dinner" }, BOUGHT);
        });
      });

      it("the same dish comes there with another meal: with its own purchases", async () => {
        const { gratin } = await planned();
        await a.store.meals.addDishes(SATURDAY, [gratin]);
        a.time = at("10:01");
        await setCheckedOn(a, SATURDAY, "Sel", true);
        await setCheckedOn(a, THURSDAY, "Sel", true);
        await converge();
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:11");
        await a.store.meals.move(SATURDAY, THURSDAY);
        await meet(order);
        await saltIs(THURSDAY, BOUGHT);
        await saltIs(FRIDAY, BOUGHT);
      });

      describe.each(["offline", "the dish planned again received"])(
        "then the move undone, %s",
        (how) => {
          it.each(GESTURES)("%s before it is kept", async (_, act, shownAs) => {
            const { gratin } = await planned();
            await act(a, THURSDAY);
            a.time = at("10:10");
            const move = await a.store.meals.move(THURSDAY, FRIDAY);
            a.time = at("10:11");
            await a.store.meals.addDishes(THURSDAY, [gratin]);
            if (how !== "offline") await converge();
            a.time = at("10:12");
            await a.store.meals.undoMove(move!);
            await meet(order);
            await saltIs(THURSDAY, shownAs);
          });
        },
      );

      it.each(GESTURES)(
        "by the other, then the move undone without knowing: %s before it is kept",
        async (_, act, shownAs) => {
          const { gratin } = await planned();
          await act(a, THURSDAY);
          a.time = at("10:10");
          const move = await a.store.meals.move(THURSDAY, FRIDAY);
          await converge();
          b.time = at("10:11");
          await b.store.meals.addDishes(THURSDAY, [gratin]);
          a.time = at("10:12");
          await a.store.meals.undoMove(move!);
          await meet(order);
          await saltIs(THURSDAY, shownAs);
        },
      );

      it.each(["nothing sent yet", "an answer lost"])(
        "then the move undone, %s, after an older uncheck of the other: the later check is kept",
        async (how) => {
          const { gratin } = await planned();
          a.time = at("10:00");
          await setCheckedOn(a, THURSDAY, "Sel", true);
          await converge();
          b.time = at("10:01");
          await setCheckedOn(b, THURSDAY, "Sel", false);
          a.time = at("10:04");
          await setCheckedOn(a, THURSDAY, "Sel", false);
          a.time = at("10:05");
          await setCheckedOn(a, THURSDAY, "Sel", true);
          a.time = at("10:10");
          const move = await a.store.meals.move(THURSDAY, FRIDAY);
          a.time = at("10:11");
          await a.store.meals.addDishes(THURSDAY, [gratin]);
          if (how === "an answer lost") {
            await a.syncAndLoseAnswer();
            await b.sync();
          }
          a.time = at("10:12");
          await a.store.meals.undoMove(move!);
          await meet(order);
          await saltIs(THURSDAY, BOUGHT);
        },
      );

      it("known limit: taken out of the list by the other before, then bought by the one that moves the meal: out of it for this meal", async () => {
        const { gratin } = await planned();
        b.time = at("10:01");
        await b.store.shopping.removeLine(await lineFor(b, THURSDAY, "Sel"));
        a.time = at("10:04");
        await setCheckedOn(a, THURSDAY, "Sel", true);
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        a.time = at("10:11");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await meet(order);
        await saltIs(THURSDAY, { ...TO_BUY, removed: true });
        await saltIs(FRIDAY, BOUGHT);
      });

      it("known limit: taken out by the other while the meal moved, then planned again by it: it keeps its state", async () => {
        const { gratin } = await planned();
        await setCheckedOn(a, THURSDAY, "Sel", true);
        await converge();
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        b.time = at("10:05");
        await b.store.meals.removeDish(THURSDAY, gratin);
        await meet(order);
        b.time = at("10:20");
        await b.store.meals.addDishes(THURSDAY, [gratin]);
        await converge();
        expect(await stateOn(a, THURSDAY)).toEqual(BOUGHT);
        expect(await stateOn(a, FRIDAY)).toEqual(BOUGHT);
      });

      it("taken out of the meal where it went, then planned again by hand: to buy", async () => {
        const { gratin } = await planned();
        await setCheckedOn(a, THURSDAY, "Sel", true);
        a.time = at("10:10");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await converge();
        a.time = at("10:11");
        await a.store.meals.removeDish(FRIDAY, gratin);
        a.time = at("10:12");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await meet(order);
        await saltIs(THURSDAY, TO_BUY);
      });
    });

    it("moved then undone while the other checks: the check is kept", async () => {
      await planned();
      const move = await a.store.meals.move(THURSDAY, FRIDAY);
      a.time = at("10:01");
      await a.store.meals.undoMove(move!);
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await shown(device, THURSDAY)).toEqual(["Gratin", "Pain"]);
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("moved by one, moved and undone by the other: nothing is lost, and it is to be sorted", async () => {
      await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      const move = await b.store.meals.move(THURSDAY, SATURDAY);
      b.time = at("09:31");
      await b.store.meals.undoMove(move!);
      await meet(order);
      await onBoth(async (device) => {
        expect(await shown(device, THURSDAY)).toContain("Gratin");
        expect(await shown(device, SATURDAY)).toContain("Gratin");
        expect(await countConflicts(device.db)).toBeGreaterThanOrEqual(2);
      });
    });

    it.each(["never marked", "« pas urgent »", "taken out of the list"])(
      "a dish taken out then planned again while the other buys its article, %s before: the purchase stays",
      async (mark) => {
        const { gratin } = await planned();
        if (mark === "« pas urgent »") {
          await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
        }
        const line = await lineOf(b, "Sel");
        if (mark === "taken out of the list") {
          await a.store.shopping.removeLine(await lineOf(a, "Sel"));
        }
        await converge();
        // Bought from the list it still showed, as from a screen left open.
        b.time = at("10:10");
        await b.store.shopping.setChecked(line, true);
        a.time = at("10:15");
        await a.store.meals.removeDish(THURSDAY, gratin);
        a.time = at("10:16");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await meet(order);
        await onBoth(async (device) => {
          expect(await shown(device, THURSDAY)).toEqual(["Gratin", "Pain"]);
          expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
          expect(await lineOf(device, "Crème")).toMatchObject({
            checked: true,
          });
          expect(await countConflicts(device.db)).toBe(0);
        });
      },
    );

    it.each([
      ["before", "10:02"],
      ["after", "10:06"],
    ])(
      "an article bought by both, by the other %s, then its dish taken out and planned again by one: still bought",
      async (_, time) => {
        const { gratin } = await planned();
        a.time = at("10:03");
        await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
        b.time = at(time);
        await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
        a.time = at("10:08");
        await a.store.meals.removeDish(THURSDAY, gratin);
        a.time = at("10:09");
        await a.store.meals.addDishes(THURSDAY, [gratin]);
        await meet(order);
        await onBoth(async (device) => {
          expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
          expect(await countConflicts(device.db)).toBe(0);
        });
      },
    );

    it("an article « pas urgent » for one, taken out of the list by the other, then its dish planned again by the first: it stays out", async () => {
      const { gratin } = await planned();
      a.time = at("10:03");
      await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
      await converge();
      b.time = at("10:06");
      await b.store.shopping.removeLine(await lineOf(b, "Sel"));
      a.time = at("10:08");
      await a.store.meals.removeDish(THURSDAY, gratin);
      a.time = at("10:09");
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      await meet(order);
      await onBoth(async (device) => {
        expect(await saltByDay(device)).toEqual({});
        expect(await shown(device, THURSDAY)).toEqual(["Gratin", "Pain"]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it.each(["received", "not received"])(
      "the move undone after the other planned the dish again in its place, %s: bought before it, still bought",
      async (how) => {
        const { gratin } = await planned();
        a.time = at("10:05");
        const move = await a.store.meals.move(THURSDAY, FRIDAY);
        await converge();
        b.time = at("10:08");
        await b.store.meals.addDishes(THURSDAY, [gratin]);
        if (how === "received") await converge();
        a.time = at("10:09");
        await a.store.meals.undoMove(move!);
        await meet(order);
        await onBoth(async (device) => {
          expect(await shown(device, THURSDAY)).toContain("Gratin");
          expect(await shown(device, FRIDAY)).not.toContain("Gratin");
          expect(await lineOf(device, "Crème")).toMatchObject({
            checked: true,
          });
        });
      },
    );

    it("a dish planned again while the other marks its article « pas urgent », as it was before its purchase: the mark stays", async () => {
      const { gratin } = await planned();
      // The old mark no longer counts, and is still there.
      await a.store.shopping.setNotUrgent(await lineOf(a, "Sel"), true);
      a.time = at("10:01");
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), true);
      a.time = at("10:02");
      await a.store.shopping.setChecked(await lineOf(a, "Sel"), false);
      await converge();
      b.time = at("10:10");
      await b.store.shopping.setNotUrgent(await lineOf(b, "Sel"), true);
      a.time = at("10:15");
      await a.store.meals.removeDish(THURSDAY, gratin);
      a.time = at("10:16");
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({
          checked: false,
          notUrgent: true,
        });
      });
    });

    it("a dish taken out then planned again on both with the picker: once, as it was, with nothing to sort", async () => {
      const { gratin } = await planned();
      await a.store.meals.removeDish(THURSDAY, gratin);
      await converge();
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      b.time = at("10:02");
      await b.store.meals.addDishes(THURSDAY, [gratin]);
      await meet(order);
      await onBoth(async (device) => {
        expect(await shown(device, THURSDAY)).toEqual(["Gratin", "Pain"]);
        const cream = await lineOf(device, "Crème");
        expect(cream).toMatchObject({ checked: true });
        expect(cream.sources).toHaveLength(1);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    it("planned again on both, then taken by one: the later check wins", async () => {
      const { gratin } = await planned();
      await a.store.meals.removeDish(THURSDAY, gratin);
      await converge();
      await a.store.meals.addDishes(THURSDAY, [gratin]);
      b.time = at("10:02");
      await b.store.meals.addDishes(THURSDAY, [gratin]);
      b.time = at("10:03");
      await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
      });
    });

    it("a text corrected on both and moved by one: keeping the other text does not bring it back to its first meal", async () => {
      const { text } = await planned();
      await a.store.meals.renameNote(text, "Baguette");
      await b.store.meals.renameNote(text, "Brioche");
      await (order === "A first" ? a : b).sync();
      await (order === "A first" ? b : a).sync();
      // The device whose version is in place moves the meal, without having
      // received the version set aside.
      const mover = order === "A first" ? a : b;
      const other = mover === a ? b : a;
      expect(await countConflicts(mover.db)).toBe(0);
      await mover.store.meals.move(THURSDAY, SATURDAY);
      await converge();

      const [conflict] = await listConflicts(other.db);
      expect(conflict).toMatchObject({ table: "mealNotes", kind: "edit" });
      await resolveConflict(
        other.db,
        { table: "mealNotes", rowId: conflict.row.id },
        "keepOther",
        { today: WEEK },
      );
      await converge();
      await onBoth(async (device) => {
        expect(await shown(device, THURSDAY)).toEqual([]);
        expect(await shown(device, SATURDAY)).toEqual([
          mover === a ? "Brioche" : "Baguette",
          "Gratin",
        ]);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });

    describe.each(["received", "not received"])(
      "a text renamed from a field left open while the other moves its meal, the move %s",
      (how) => {
        /** B opens « Pain », A does `gesture`, then B writes « Brioche ». */
        async function renamedMeanwhile(gesture: (text: string) => unknown) {
          const { text } = await planned();
          const [day] = selectMeals(await readSnapshot(b.db), THURSDAY.date, 1);
          const [opened] = day.items.dinner.flatMap((item) =>
            item.kind === "note" ? [{ seen: item.seen }] : [],
          );
          await gesture(text);
          if (how === "received") {
            await a.sync();
            await b.sync();
          }
          b.time = at("10:05");
          await b.store.meals.renameNote(text, "Brioche", opened);
          await meet(order);
        }

        it("renamed, in its new meal", async () => {
          await renamedMeanwhile(() => a.store.meals.move(THURSDAY, SATURDAY));
          await onBoth(async (device) => {
            expect(await week(device)).toEqual({
              thursday: [],
              friday: ["Soupe"],
              saturday: ["Brioche", "Gratin"],
            });
            expect(await countConflicts(device.db)).toBe(0);
          });
        });

        it("in a swap too", async () => {
          await renamedMeanwhile(() => a.store.meals.move(THURSDAY, FRIDAY));
          await onBoth(async (device) => {
            expect(await week(device)).toEqual({
              thursday: ["Soupe"],
              friday: ["Brioche", "Gratin"],
              saturday: [],
            });
            expect(await countConflicts(device.db)).toBe(0);
          });
        });

        it("renamed by the other too: both texts are in the new meal, to sort", async () => {
          await renamedMeanwhile(async (text) => {
            await a.store.meals.renameNote(text, "Baguette");
            a.time = at("10:01");
            await a.store.meals.move(THURSDAY, SATURDAY);
          });
          await onBoth(async (device) => {
            expect(await countConflicts(device.db)).toBe(1);
            const texts = (await device.db.mealNotes.toArray()).filter(
              (row) => row.deletedAt === null,
            );
            expect(texts.map(({ label }) => label).sort()).toEqual([
              "Baguette",
              "Brioche",
            ]);
            for (const row of texts) expect(row).toMatchObject(SATURDAY);
          });
        });

        it("taken out by the other after the move: the new text is there", async () => {
          await renamedMeanwhile(async (text) => {
            await a.store.meals.move(THURSDAY, SATURDAY);
            a.time = at("10:01");
            await a.store.meals.removeNote(text);
          });
          await onBoth(async (device) => {
            expect(await shown(device, SATURDAY)).toEqual([
              "Brioche",
              "Gratin",
            ]);
          });
        });
      },
    );

    it.each(["received", "not received"])(
      "an article checked from the list still open, the move %s, then the meal moved again by the other: it follows to the end",
      async (how) => {
        await planned();
        const open = await lineOf(b, "Sel");
        await a.store.meals.move(THURSDAY, FRIDAY);
        await a.sync();
        if (how === "received") await b.sync();
        b.time = at("10:05");
        await b.store.shopping.setChecked(open, true);
        a.time = at("10:06");
        await a.store.meals.move(FRIDAY, SATURDAY);
        await meet(order);
        await onBoth(async (device) => {
          expect(await shown(device, SATURDAY)).toEqual(["Gratin", "Pain"]);
          expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
          expect(await countConflicts(device.db)).toBe(0);
        });
      },
    );

    it("a text moved to two meals: keeping the other version takes its meal", async () => {
      const { text } = await planned();
      await a.store.meals.move(THURSDAY, SATURDAY);
      await b.store.meals.move(THURSDAY, FRIDAY);
      await meet(order);
      const [conflict] = await listConflicts(a.db);
      await resolveConflict(
        a.db,
        { table: "mealNotes", rowId: conflict.row.id },
        "keepOther",
        { today: WEEK },
      );
      await converge();
      const kept = order === "A first" ? FRIDAY : SATURDAY;
      await onBoth(async (device) => {
        expect(await device.db.mealNotes.get(text)).toMatchObject(kept);
        expect(await countConflicts(device.db)).toBe(0);
      });
    });
  });

  describe("an article written once its dish was taken out, with no move: what the server journals of it (ticket #198)", () => {
    const SALT = { dish: "Gratin", label: "Sel" };
    const PEPPER = { dish: "Tian", label: "Poivre" };
    const both = [SALT, PEPPER];

    /** Two dishes alike, taken out by A while B had its list open. */
    async function takenOut(gesture: "« Annuler »" | "a check" | "a store") {
      const market = await a.store.stores.create({ label: "Marché" });
      const grocer = await a.store.stores.create({ label: "Épicerie" });
      const dishes: string[] = [];
      for (const { dish, label } of both) {
        const ingredients = [{ label, defaultStoreId: null }];
        dishes.push(
          await a.store.dishes.save({
            name: dish,
            categoryIds: [],
            ingredients,
          }),
        );
      }
      await a.store.meals.addDishes(THURSDAY, dishes);
      await converge();

      const acts: (() => Promise<unknown>)[] = [];
      const others: (() => Promise<unknown>)[] = [];
      for (const { label } of both) {
        const line = await lineOf(b, label);
        const { shopping } = b.store;
        if (gesture === "« Annuler »") {
          const removed = await shopping.removeLine(line);
          acts.push(() => shopping.restoreLine(removed));
        } else if (gesture === "a check") {
          acts.push(() => shopping.setChecked(line, true));
        } else {
          acts.push(() => shopping.moveToStore(line, market));
        }
        const theirs = await lineOf(a, label);
        others.push(() => a.store.shopping.moveToStore(theirs, grocer));
      }
      await converge();
      for (const dish of dishes) await a.store.meals.removeDish(THURSDAY, dish);
      // Something else since: B knows of more than the removal.
      await a.store.stores.create({ label: "Halles" });
      await converge();
      b.time = at("10:05");
      for (const act of acts) await act();
      const rowIds = dishes.map((id) =>
        mealDishId(THURSDAY.date, THURSDAY.slot, id),
      );
      return { dishes, rowIds, others };
    }

    /** The article of the dish of each row, and the versions set aside. */
    const articlesOf = async (device: Device, mealDish: string) =>
      (await device.db.shoppingItems.toArray()).filter(
        (row) => row.mealDishId === mealDish,
      );

    it.each(["« Annuler »", "a check", "a store"] as const)(
      "%s: B says it knew nothing of the removal",
      async (gesture) => {
        const { rowIds } = await takenOut(gesture);
        const cursor = await readCursor(b.db);
        const queued = await listPendingMutations(b.db);
        for (const [index, rowId] of rowIds.entries()) {
          const removal = (await b.db.mealDishes.get(rowId))!.serverVersion!;
          expect(removal).toBeLessThan(cursor);
          const { table, rowId: article, knownVersion } = queued[index];
          expect(table).toBe("shoppingItems");
          expect(await b.db.shoppingItems.get(article)).toMatchObject({
            mealDishId: rowId,
          });
          expect(knownVersion).toBe(removal - 1);
        }
        await converge();
        const { rows } = await database.client.query<{ known: string }>(
          "select known_version as known from sync_journal where mutation_id = any($1) order by seq",
          [queued.map(({ id }) => id)],
        );
        expect(rows.map(({ known }) => Number(known))).toEqual(
          queued.map(({ knownVersion }) => knownVersion),
        );
      },
    );

    it.each(
      (["« Annuler »", "a check", "a store"] as const).flatMap((gesture) =>
        ORDERS.map((order) => ({ gesture, order })),
      ),
    )(
      "$gesture, $order: nothing else changes with it",
      async ({ gesture, order }) => {
        const { dishes, rowIds, others } = await takenOut(gesture);
        // The second says all B knows, as it did before ticket #180.
        const [, second] = await listPendingMutations(b.db);
        await b.db.mutations.update(second.seq!, {
          knownVersion: await readCursor(b.db),
        });
        a.time = at("10:04");
        for (const other of others) await other();
        await meet(order);
        a.time = at("10:10");
        await a.store.meals.addDishes(THURSDAY, dishes);
        await converge();

        await onBoth(async (device) => {
          const [salt, pepper] = await Promise.all(
            rowIds.map(async (rowId) =>
              (await articlesOf(device, rowId)).map((row) => ({
                storeId: row.storeId,
                storeOverridden: row.storeOverridden,
                checked: row.checked,
                checkedAt: row.checkedAt,
                removed: row.removed,
                removedAt: row.removedAt,
                deletedAt: row.deletedAt,
                setAside: row.conflictOf !== null,
              })),
            ),
          );
          const inOrder = (rows: typeof salt) =>
            rows.map((row) => JSON.stringify(row)).sort();
          expect(salt.length).toBeGreaterThan(0);
          expect(inOrder(salt)).toEqual(inOrder(pepper));
        });
        const { rows } = await database.client.query<{ outcome: string }>(
          `select outcome from sync_journal
           where device_id = $1 and row_id = any($2)
           order by seq desc limit 2`,
          [
            await readDeviceId(b.db),
            await Promise.all(
              rowIds.map(
                async (rowId) =>
                  (await articlesOf(b, rowId)).find(
                    (row) => row.conflictOf === null,
                  )!.id,
              ),
            ),
          ],
        );
        expect(rows).toHaveLength(2);
        expect(rows[0]).toEqual(rows[1]);
      },
    );
  });

  it("« Annuler » leaves alone a dish the other took out or moved on meanwhile", async () => {
    const { gratin } = await planned();
    const move = await a.store.meals.move(THURSDAY, FRIDAY);
    await converge();
    await b.store.meals.removeDish(FRIDAY, gratin);
    await b.store.meals.move(THURSDAY, SATURDAY);
    await converge();
    await a.store.meals.undoMove(move!);
    await converge();
    await onBoth(async (device) => {
      expect(await week(device)).toEqual({
        thursday: ["Pain"],
        friday: [],
        saturday: ["Soupe"],
      });
      expect(await countConflicts(device.db)).toBe(0);
    });
  });

  it("keeps a check when the push of the move stops halfway", async () => {
    await planned();
    await b.store.shopping.setChecked(await lineOf(b, "Sel"), true);
    // 199 changes before the move: its own do not fit in the first push.
    for (let index = 0; index < 199; index += 1) {
      await a.store.shopping.addItem({
        label: `Article ${index}`,
        storeId: null,
      });
    }
    await a.store.meals.move(THURSDAY, SATURDAY);
    a.pushesBeforeFailure = 1;
    await a.engine.sync();
    await b.sync();
    // The dish is in both meals meanwhile, never in none.
    expect(await shown(b, SATURDAY)).toEqual(["Gratin"]);
    expect(await shown(b, THURSDAY)).toEqual(["Gratin", "Pain"]);

    a.pushesBeforeFailure = null;
    await converge();
    await onBoth(async (device) => {
      expect(await shown(device, THURSDAY)).toEqual([]);
      expect(await shown(device, SATURDAY)).toEqual(["Gratin", "Pain"]);
      expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
      expect(await lineOf(device, "Crème")).toMatchObject({ checked: true });
    });
  });

  it("« Annuler » of a move, larger than a push: what was bought before the move and since stays bought (ticket #198)", async () => {
    const labels = Array.from({ length: 210 }, (_, index) => `Épice ${index}`);
    const dish = await a.store.dishes.save({
      name: "Curry",
      categoryIds: [],
      ingredients: labels.map((label) => ({ label, defaultStoreId: null })),
    });
    await a.store.meals.addDishes(THURSDAY, [dish]);
    a.time = at("09:00");
    await a.store.shopping.setChecked(await lineOf(a, labels[0]!), true);
    a.time = at("10:10");
    const move = await a.store.meals.move(THURSDAY, FRIDAY);
    await converge();
    a.time = at("10:11");
    const { lines } = selectShoppingList(await readSnapshot(a.db), WEEK);
    for (const line of lines) await a.store.shopping.setChecked(line, true);
    await converge();
    a.time = at("10:12");
    await a.store.meals.undoMove(move!);
    // The dish comes back in one push, and leaves the other meal in the next.
    expect(await listPendingMutations(a.db)).toHaveLength(211);
    await converge();
    await onBoth(async (device) => {
      const list = selectShoppingList(await readSnapshot(device.db), WEEK);
      expect(list.lines).toHaveLength(210);
      expect(list.lines.filter(({ checked }) => !checked)).toEqual([]);
    });
  });

  it("never sends a move in two pushes: the network cannot leave a dish in both meals", async () => {
    const { gratin } = await planned();
    for (let index = 0; index < 199; index += 1) {
      await a.store.shopping.addItem({
        label: `Article ${index}`,
        storeId: null,
      });
    }
    a.time = at("10:01");
    await a.store.meals.move(THURSDAY, SATURDAY);
    a.pushesBeforeFailure = 1;
    await a.engine.sync();
    await b.sync();
    // Nothing of the move yet, and nothing to take out of Saturday.
    expect(await shown(b, THURSDAY)).toEqual(["Gratin", "Pain"]);
    expect(await shown(b, SATURDAY)).toEqual([]);
    await b.store.meals.removeDish(THURSDAY, gratin);
    a.pushesBeforeFailure = null;
    await converge();
    await onBoth(async (device) => {
      expect(await shown(device, THURSDAY)).toEqual([]);
      expect(await shown(device, SATURDAY)).toEqual(["Gratin", "Pain"]);
      expect(await countConflicts(device.db)).toBe(0);
    });
  });

  it.each(["A first", "B first"] as const)(
    "a store changed knowingly, while the pull of the other had failed: no conflict once the meal moves (%s)",
    async (order) => {
      const market = await a.store.stores.create({ label: "Marché" });
      const grocer = await a.store.stores.create({ label: "Primeur" });
      await planned();
      await b.store.shopping.moveToStore(await lineOf(b, "Sel"), market);
      // Its push arrives, the pull that follows does not.
      b.pullsFail = true;
      await b.engine.sync();
      b.pullsFail = false;
      await a.sync();
      a.time = at("10:01");
      await a.store.shopping.moveToStore(await lineOf(a, "Sel"), grocer);
      b.time = at("10:02");
      await b.store.meals.move(THURSDAY, SATURDAY);
      await meet(order);
      await onBoth(async (device) => {
        expect(await lineOf(device, "Sel")).toMatchObject({ storeId: grocer });
        expect(await countConflicts(device.db)).toBe(0);
      });
    },
  );

  it("a note moved by both, the queue of one aiming at its version set aside: the place is still contested", async () => {
    await planned();
    const note = await a.store.meals.addRemark(THURSDAY, "4 personnes");
    await converge();
    await a.store.meals.changeRemark(note, "6 personnes");
    await a.store.meals.move(THURSDAY, FRIDAY);
    await a.sync();
    await b.store.meals.changeRemark(note, "8 personnes");
    for (let index = 0; index < 199; index += 1) {
      await b.store.shopping.addItem({
        label: `Article ${index}`,
        storeId: null,
      });
    }
    b.time = at("10:01");
    await b.store.meals.move(THURSDAY, SATURDAY);
    await b.sync();
    await converge();
    await onBoth(async (device) => {
      const rows = await device.db.mealRemarks.toArray();
      expect(rows.find((row) => row.id === note)).toMatchObject(FRIDAY);
      expect(rows.find((row) => row.conflictOf === note)).toMatchObject(
        SATURDAY,
      );
    });
  });

  it.each(["the other", "the same device"])(
    "« Annuler » in the list, once %s has moved the meal: it acts where the dish is",
    async (mover) => {
      const market = await a.store.stores.create({ label: "Marché" });
      await planned();
      const salt = await lineOf(b, "Sel");
      const cream = await lineOf(b, "Crème");
      const removed = await b.store.shopping.removeLine(salt);
      await b.store.shopping.moveToStore(cream, market);
      b.time = at("09:31");
      if (mover === "the other") {
        await a.store.meals.move(THURSDAY, FRIDAY);
        await a.sync();
        await b.sync();
      } else {
        await b.store.meals.move(THURSDAY, FRIDAY);
      }
      b.time = at("09:32");
      await b.store.shopping.restoreLine(removed);
      await b.store.shopping.moveToStore(cream, null);
      await converge();
      await onBoth(async (device) => {
        for (const label of ["Sel", "Crème"]) {
          expect(await lineOf(device, label)).toMatchObject({ storeId: null });
        }
        expect(await countConflicts(device.db)).toBe(0);
      });
    },
  );

  // The version of B is set aside, then sorted by A before the move B made
  // of the meal arrives: that move aims at a version nobody sees any more.
  describe.each(["slow", "lost"] as const)(
    "a version set aside, its answer %s, sorted by the other before the move arrives",
    (answer) => {
      /** B sends what it did, then moves the meal, that waits on the device. */
      async function sortedBeforeTheMove(choice: ResolutionChoice) {
        if (answer === "slow") {
          // The answer arrives, and the move is left for the next push.
          for (let index = 0; index < 199; index += 1) {
            await b.store.shopping.addItem({
              label: `Article ${index}`,
              storeId: null,
            });
          }
          b.time = at("10:01");
          await b.store.meals.move(THURSDAY, SATURDAY);
          b.pushesBeforeFailure = 1;
          await b.engine.sync();
          b.pushesBeforeFailure = null;
        } else {
          await b.syncAndLoseAnswer();
        }
        expect(await countPendingMutations(b.db)).toBeGreaterThan(0);
        await a.sync();
        a.time = at("10:30");
        for (const { table, row } of await listConflicts(a.db)) {
          await resolveConflict(a.db, { table, rowId: row.id }, choice, {
            today: WEEK,
            now: () => new Date(a.time),
          });
        }
        expect(await countConflicts(a.db)).toBe(0);
        await a.sync();
        if (answer === "lost") {
          b.time = at("11:00");
          await b.store.meals.move(THURSDAY, SATURDAY);
        }
        await converge();
      }

      describe.each([
        ["keepCurrent", "Baguette", "6 personnes"],
        ["keepOther", "Brioche", "8 personnes"],
      ] as const)("%s", (choice, label, persons) => {
        async function corrected(movedByA: boolean) {
          const { text } = await planned();
          const note = await a.store.meals.addRemark(THURSDAY, "4 personnes");
          await converge();
          await a.store.meals.renameNote(text, "Baguette");
          await a.store.meals.changeRemark(note, "6 personnes");
          if (movedByA) await a.store.meals.move(THURSDAY, FRIDAY);
          await a.sync();
          await b.store.meals.renameNote(text, "Brioche");
          await b.store.meals.changeRemark(note, "8 personnes");
          return { text, note };
        }

        it("the text and the note go with the meal", async () => {
          const { text, note } = await corrected(false);
          await sortedBeforeTheMove(choice);
          await onBoth(async (device) => {
            expect(await shown(device, THURSDAY)).toEqual([]);
            expect(await device.db.mealNotes.get(text)).toMatchObject({
              ...SATURDAY,
              label,
            });
            expect(await device.db.mealRemarks.get(note)).toMatchObject({
              ...SATURDAY,
              label: persons,
            });
            expect(await countConflicts(device.db)).toBe(0);
          });
        });

        it("moved by the other too: the place is to be sorted", async () => {
          const { text, note } = await corrected(true);
          await sortedBeforeTheMove(choice);
          await onBoth(async (device) => {
            for (const [table, id] of [
              ["mealNotes", text],
              ["mealRemarks", note],
            ] as const) {
              const rows = await device.db[table].toArray();
              expect(rows.find((row) => row.id === id)).toMatchObject(FRIDAY);
              expect(rows.find((row) => row.conflictOf === id)).toMatchObject({
                ...SATURDAY,
                deletedAt: null,
              });
            }
            expect(await countConflicts(device.db)).toBe(2);
          });
        });

        it("the dish moves, with a store that one of them chose", async () => {
          const market = await a.store.stores.create({ label: "Marché" });
          const grocer = await a.store.stores.create({ label: "Primeur" });
          await planned();
          await a.store.shopping.moveToStore(await lineOf(a, "Sel"), market);
          await a.sync();
          await b.store.shopping.moveToStore(await lineOf(b, "Sel"), grocer);
          await sortedBeforeTheMove(choice);
          await onBoth(async (device) => {
            expect(await shown(device, THURSDAY)).toEqual([]);
            expect(await shown(device, SATURDAY)).toEqual(["Gratin", "Pain"]);
            const kept = [
              (await lineOf(device, "Sel")).storeId,
              ...(await listConflicts(device.db)).map(
                ({ row }) => (row as { storeId: string | null }).storeId,
              ),
            ];
            const chosen = choice === "keepCurrent" ? market : grocer;
            expect(kept).toContain(chosen);
          });
        });
      });
    },
  );

  // Whatever both do offline, and however they meet: the two devices end the
  // same, no mutation is refused, and nothing planned disappears.
  it.each(Array.from({ length: 60 }, (_, index) => index + 1))(
    "any sequence of moves, additions, checks and « Annuler » (%i)",
    async (seed) => {
      let state = seed * 2_654_435_761;
      const random = (max: number) => {
        // xorshift: the same sequence for a seed.
        state ^= state << 13;
        state ^= state >>> 17;
        state ^= state << 5;
        return (state >>> 0) % max;
      };
      const pick = <Item>(items: readonly Item[]) =>
        items[random(items.length)];
      const stores = [
        await a.store.stores.create({ label: "Marché" }),
        await a.store.stores.create({ label: "Primeur" }),
        null,
      ];
      const { gratin, soup, tart } = await planned();
      const slots = [THURSDAY, FRIDAY, SATURDAY];
      await a.store.meals.addRemark(THURSDAY, "6 personnes");
      const expected = new Set([gratin, soup]);
      const undo = new Map<Device, () => Promise<void>>();
      let minute = 0;

      for (let step = 0; step < 30; step += 1) {
        const device = pick([a, b]);
        minute += 1;
        device.time = new Date(
          Date.parse(at("10:00")) + minute * 60_000,
        ).toISOString();
        switch (random(9)) {
          case 0:
          case 1: {
            const move = await device.store.meals.move(
              pick(slots),
              pick(slots),
            );
            if (move !== null) {
              undo.set(device, () => device.store.meals.undoMove(move));
            }
            break;
          }
          case 2:
            await undo.get(device)?.();
            undo.delete(device);
            break;
          case 3: {
            const dish = pick([gratin, soup, tart]);
            await device.store.meals.addDishes(pick(slots), [dish]);
            expected.add(dish);
            break;
          }
          case 4:
          case 5:
          case 6: {
            const { lines } = selectShoppingList(
              await readSnapshot(device.db),
              WEEK,
            );
            if (lines.length === 0) break;
            const line = pick(lines);
            const { shopping } = device.store;
            switch (random(5)) {
              case 0:
                await shopping.moveToStore(line, pick(stores));
                break;
              case 1:
                await shopping.setNotUrgent(line, random(2) === 0);
                break;
              case 2: {
                const removed = await shopping.removeLine(line);
                undo.set(device, () => shopping.restoreLine(removed));
                break;
              }
              default:
                await shopping.setChecked(line, !line.checked);
            }
            break;
          }
          case 7:
            await device.syncAndLoseAnswer();
            break;
          default:
            await device.sync();
        }
      }
      await meet(pick(ORDERS));

      expect(await journalOutcomes()).not.toHaveProperty("rejected");
      const live = (await a.db.mealDishes.toArray()).filter(
        (row) => row.deletedAt === null,
      );
      expect(new Set(live.map((row) => row.dishId))).toEqual(expected);
      const texts = (await a.db.mealNotes.toArray()).filter(
        (row) => row.deletedAt === null && row.conflictOf === null,
      );
      expect(texts.map((row) => row.label)).toEqual(["Pain"]);
      const notes = (await a.db.mealRemarks.toArray()).filter(
        (row) => row.deletedAt === null && row.conflictOf === null,
      );
      expect(notes.map((row) => row.label)).toEqual(["6 personnes"]);
    },
  );

  // The shop (ticket #180): one phone, there and most often offline, does
  // nothing but use the list; the other, at home, changes the week. Each dish
  // planned is followed from meal to meal with the gestures made on its
  // articles, and the latest of them must be what the list shows.
  // `apart`: a slot a dish was in only takes that same dish again, and the
  // stores chosen are followed too. `mixed`: any dish goes anywhere, so that a
  // gesture may be about several of them.
  // The first to send is the one whose gestures reach the server as it makes
  // them, while the other keeps its own for long.
  const SEEDS = Array.from({ length: 10 }, (_, index) => index + 1);
  describe.each(["apart", "mixed"] as const)("in the shop, %s", (mode) => {
    const isMixed = mode === "mixed";
    const GROUPS = [
      ["checked", "checkedAt"],
      ["notUrgent", "notUrgentAt"],
      ["removed", "removedAt"],
    ] as const;
    type Gestures = Record<string, unknown>;
    type StateRow =
      Dataset["shoppingItems"][number] | Dataset["shoppingDishes"][number];
    /** A dish planned once, wherever it is moved. */
    interface Planned {
      name: string;
      dishId: string;
      /**
       * The other times the dish was planned in a meal this one went through:
       * B, who does not know, may have done for one what now shows for the
       * other.
       */
      mates: Set<Planned>;
      /** By article, then by gesture: the latest value, and its time. */
      gestures: Map<string, Gestures>;
      /** By article, the store chosen and whether one was. */
      store: Map<string, [unknown, unknown]>;
    }

    describe.each(ORDERS)("%s", (order) => {
      it.each(SEEDS)(
        "whatever the other plans, moves and undoes, no gesture on the list is lost (%i)",
        { timeout: 30_000 },
        async (seed) => {
          let state = (seed * 2_654_435_761) | 0;
          const random = (max: number) => {
            state ^= state << 13;
            state ^= state >>> 17;
            state ^= state << 5;
            return (state >>> 0) % max;
          };
          const pick = <Item>(items: readonly Item[]) =>
            items[random(items.length)]!;
          // What was done, for a sequence that fails.
          const steps: string[] = [];
          const say = (text: string) => void steps.push(text);

          const market = await a.store.stores.create({ label: "Marché" });
          const grocer = await a.store.stores.create({ label: "Épicerie" });
          const stores = [market, grocer, null];
          const gratin = await a.store.dishes.save({
            name: "Gratin",
            categoryIds: [],
            ingredients: ["Crème", "Sel"].map((label) => ({
              label,
              defaultStoreId: null,
            })),
          });
          const tian = await a.store.dishes.save({
            name: "Tian",
            categoryIds: [],
            ingredients: ["Sel", "Ail"].map((label) => ({
              label,
              defaultStoreId: market,
            })),
          });
          const soup = await newDish(a, "Soupe");
          const names: Record<string, string> = {
            [gratin]: "Gratin",
            [tian]: "Tian",
            [soup]: "Soupe",
          };
          const dishIds = [gratin, tian, soup];
          const slots: MealRef[] = [
            THURSDAY,
            FRIDAY,
            SATURDAY,
            ...(isMixed
              ? []
              : [{ date: SATURDAY.date, slot: "dinner" as const }]),
          ];
          const nameOf = (slot: MealRef) =>
            `${slot.date.slice(8)}${slot.slot[0]}`;
          await a.store.meals.addDishes(THURSDAY, [gratin, soup]);
          await a.store.meals.addDishes(FRIDAY, [tian]);
          await converge();

          const meals = new Map<string, Planned>();
          let mealsOnServer = new Map<string, Planned>();
          let mealsOfB = new Map<string, Planned>();
          /** Every planned dish a row ever held. */
          const owners = new Map<string, Set<Planned>>();
          const inShop: {
            planned: Planned;
            article: string;
            gestures: Gestures;
          }[] = [];
          let count = 0;
          const lastPlace = new Map<Planned, string>();
          /** The rows a dish left by a move, not taken out of it since. */
          const leftByMove = new Set<string>();
          let isPlannedAgain = false;

          const stateRows = async (device: Device): Promise<StateRow[]> => [
            ...(await device.db.shoppingItems.toArray()),
            ...(await device.db.shoppingDishes.toArray()),
          ];
          const articleOf = (row: StateRow) =>
            "dishIngredientId" in row ? row.dishIngredientId! : "dish";
          const liveRows = async (device: Device) =>
            (await device.db.mealDishes.toArray()).filter(
              (row) => row.deletedAt === null,
            );
          const rowIn = (slot: MealRef, dishId: string) =>
            mealDishId(slot.date, slot.slot, dishId);
          const own = (id: string, planned: Planned) => {
            const held = owners.get(id) ?? new Set();
            owners.set(id, held);
            for (const other of held) {
              if (other === planned) continue;
              for (const mate of [other, ...other.mates]) {
                if (mate !== planned) planned.mates.add(mate);
              }
            }
            held.add(planned);
          };
          const remember = (
            planned: Planned,
            article: string,
            gestures: Gestures,
          ) => {
            const known = planned.gestures.get(article) ?? {};
            for (const [mark, time] of GROUPS) {
              const made = gestures[time] as string | null | undefined;
              if (made == null || made < ((known[time] as string) ?? ""))
                continue;
              known[mark] = gestures[mark];
              known[time] = made;
            }
            planned.gestures.set(article, known);
          };
          const place = async (slot: MealRef, dishId: string) => {
            const id = rowIn(slot, dishId);
            if (leftByMove.has(id)) isPlannedAgain = true;
            const before = owners.get(id);
            if (before !== undefined && !isMixed) {
              meals.set(id, [...before][0]!);
              return;
            }
            const planned: Planned = {
              name: `${names[dishId]}#${++count}`,
              dishId,
              mates: new Set(),
              gestures: new Map(),
              store: new Map(),
            };
            // It finds what the slot held, as the phone that plans it sees it;
            // to buy again if the one before left by a move (ticket #198).
            for (const row of await stateRows(a)) {
              if (row.mealDishId !== id || leftByMove.has(id)) continue;
              remember(planned, articleOf(row), { ...row });
            }
            own(id, planned);
            meals.set(id, planned);
          };
          for (const id of [gratin, soup]) await place(THURSDAY, id);
          await place(FRIDAY, tian);
          mealsOnServer = new Map(meals);
          mealsOfB = new Map(meals);

          const note = async (
            device: Device,
            known: Map<string, Planned>,
            late = false,
          ) => {
            for (const row of await stateRows(device)) {
              const planned = known.get(row.mealDishId!);
              if (planned === undefined) continue;
              const done = GROUPS.filter(
                ([, time]) => row[time] === device.time,
              );
              if (done.length === 0) continue;
              const gestures = Object.fromEntries(
                done.flatMap(([mark, time]) => [
                  [mark, row[mark]],
                  [time, row[time]],
                ]),
              );
              say(
                `      ${planned.name} ${articleOf(row).slice(0, 4)} ${JSON.stringify(gestures)}`,
              );
              remember(planned, articleOf(row), gestures);
              if (device === b || late) {
                inShop.push({ planned, article: articleOf(row), gestures });
              }
            }
          };
          const undoLine = new Map<
            Device,
            { known: Map<string, Planned>; run: () => Promise<void> }
          >();
          const actOnList = async (
            device: Device,
            known: Map<string, Planned>,
          ) => {
            const who = device === a ? "A" : "B";
            const { lines } = selectShoppingList(
              await readSnapshot(device.db),
              WEEK,
            );
            const undoable = undoLine.get(device);
            if (undoable !== undefined && random(3) === 0) {
              say(`${device.time.slice(11, 16)} ${who} restoreLine`);
              await undoable.run();
              await note(device, new Map([...undoable.known, ...known]), true);
              undoLine.delete(device);
              return;
            }
            if (lines.length === 0) return;
            const line = pick(
              lines.sort((one, two) => one.label.localeCompare(two.label)),
            );
            const { shopping } = device.store;
            const sources =
              random(2) === 0 ? line.sources : [pick(line.sources)];
            const gesture = random(device === a ? 11 : 9);
            const when = device.time.slice(11, 16);
            if (gesture < 2) {
              const wanted = random(3) !== 0;
              say(`${when} ${who} notUrgent=${wanted} ${line.label}`);
              await shopping.setNotUrgent({ ...line, sources }, wanted);
            } else if (gesture === 2) {
              say(`${when} ${who} remove ${line.label} x${sources.length}`);
              const removed = await shopping.removeLine({ ...line, sources });
              undoLine.set(device, {
                known: new Map(known),
                run: () => shopping.restoreLine(removed),
              });
            } else if (gesture === 3) {
              say(`${when} ${who} clearTaken`);
              const cleared = await shopping.clearTaken(lines);
              undoLine.set(device, {
                known: new Map(known),
                run: () => shopping.restoreLine(cleared),
              });
            } else if (gesture < 9) {
              say(
                `${when} ${who} check=${!line.checked} ${line.label} x${sources.length}/${line.sources.length}`,
              );
              await shopping.setChecked({ ...line, sources }, !line.checked);
            } else {
              const store = pick(stores);
              say(`${when} A store ${line.label} ${stores.indexOf(store)}`);
              await shopping.moveToStore({ ...line, sources }, store);
              for (const source of sources) {
                if (source.kind === "manual") continue;
                for (const row of await stateRows(a)) {
                  if (row.mealDishId !== source.mealDishId) continue;
                  if (
                    source.kind === "planned" &&
                    articleOf(row) !== source.dishIngredientId
                  ) {
                    continue;
                  }
                  known
                    .get(row.mealDishId!)!
                    .store.set(articleOf(row), [
                      row.storeId,
                      row.storeOverridden,
                    ]);
                }
              }
            }
            await note(device, known);
          };

          /** Whether a row may take a planned dish, when none may share one. */
          const isFree = (id: string, planned: Planned) =>
            isMixed ||
            [...(owners.get(id) ?? [])].every((one) => one === planned);
          let undoable: Awaited<ReturnType<LocalStore["meals"]["move"]>> = null;
          const follow = (
            changes: { dishId: string; from: MealRef; to: MealRef }[],
            before: Map<string, Planned>,
            live: Set<string>,
          ) => {
            // Its message « Annuler » in the list is gone by then: what it
            // brings back would stay in the meal the dish left, if that dish
            // moves again before it is sent (a known limit).
            undoLine.delete(a);
            for (const { dishId, from } of changes) {
              const id = rowIn(from, dishId);
              if (live.has(id)) continue;
              meals.delete(id);
              leftByMove.add(id);
            }
            for (const { dishId, from, to } of changes) {
              const planned = before.get(rowIn(from, dishId));
              if (planned === undefined || live.has(rowIn(from, dishId)))
                continue;
              const id = rowIn(to, dishId);
              const there = before.get(id);
              if (there !== undefined) {
                // One dish now, with the latest gestures of both.
                for (const [article, gestures] of planned.gestures) {
                  remember(there, article, gestures);
                }
                for (const mate of [planned, ...planned.mates]) {
                  if (mate !== there) there.mates.add(mate);
                }
                continue;
              }
              meals.set(id, planned);
              own(id, planned);
            }
          };

          const syncB = async (how: number) => {
            const atPush = new Map(mealsOnServer);
            const act = async () => {
              b.time = b.time.replace(":00.000Z", ":30.000Z");
              await actOnList(b, mealsOfB);
            };
            if (how === 0) {
              say("   B sync, answer lost");
              await b.syncAndLoseAnswer();
            } else if (how === 1) {
              say("   B push, no pull");
              b.pullsFail = true;
              await b.engine.sync();
              b.pullsFail = false;
            } else if (how === 2) {
              say("   B sync, acting before the answer of the push");
              b.beforePushAnswer = act;
              await b.engine.sync();
              b.beforePushAnswer = null;
            } else if (how === 3) {
              say("   B sync, acting before the answer of the pull");
              b.beforePullAnswer = act;
              await b.engine.sync();
              b.beforePullAnswer = null;
            } else {
              say("   B sync");
              await b.engine.sync();
            }
            if (b.engine.getState().status === "synced") mealsOfB = atPush;
          };

          for (let step = 0; step < 30; step += 1) {
            const time = new Date(
              Date.parse(at("10:01")) + step * 60_000,
            ).toISOString();
            if (random(5) < 2) {
              b.time = time;
              await actOnList(b, mealsOfB);
              if (order === "B first") await syncB(random(6));
              continue;
            }
            if (order === "A first" && random(8) === 0) {
              b.time = time;
              await syncB(random(6));
              expect((await liveRows(b)).map(({ id }) => id).sort()).toEqual(
                [...mealsOfB.keys()].sort(),
              );
              continue;
            }
            a.time = time;
            const when = time.slice(11, 16);
            const before = new Map(meals);
            switch (random(7)) {
              case 0:
              case 1:
              case 2: {
                const from = pick(slots);
                const to = pick(slots);
                const one = [...meals].filter(
                  ([id, { dishId }]) => id === rowIn(from, dishId),
                );
                const two = [...meals].filter(
                  ([id, { dishId }]) => id === rowIn(to, dishId),
                );
                if (
                  !one.every(
                    ([, planned]) =>
                      isFree(rowIn(to, planned.dishId), planned) ||
                      meals.has(rowIn(to, planned.dishId)),
                  ) ||
                  !two.every(
                    ([, planned]) =>
                      isFree(rowIn(from, planned.dishId), planned) ||
                      meals.has(rowIn(from, planned.dishId)),
                  )
                ) {
                  break;
                }
                const move = await a.store.meals.move(from, to);
                if (move === null) break;
                say(`${when} A move ${nameOf(from)} -> ${nameOf(to)}`);
                undoable = move;
                follow(
                  move.dishes,
                  before,
                  new Set((await liveRows(a)).map(({ id }) => id)),
                );
                break;
              }
              case 3: {
                if (undoable === null) break;
                const back = undoable.dishes
                  .filter(({ dishId, to }) => meals.has(rowIn(to, dishId)))
                  .map(({ dishId, from, to }) => ({
                    dishId,
                    from: to,
                    to: from,
                  }));
                if (
                  !back.every(({ dishId, from, to }) =>
                    isFree(rowIn(to, dishId), meals.get(rowIn(from, dishId))!),
                  )
                ) {
                  break;
                }
                say(`${when} A undo move`);
                await a.store.meals.undoMove(undoable);
                follow(
                  back,
                  before,
                  new Set((await liveRows(a)).map(({ id }) => id)),
                );
                undoable = null;
                break;
              }
              case 4: {
                const slot = pick(slots);
                const dishId = pick(dishIds);
                const id = rowIn(slot, dishId);
                if (meals.has(id)) break;
                const held = [...(owners.get(id) ?? [])];
                if (
                  !isMixed &&
                  held.length > 0 &&
                  ([...meals.values()].includes(held[0]!) ||
                    lastPlace.get(held[0]!) !== id)
                ) {
                  break;
                }
                say(`${when} A add ${names[dishId]} ${nameOf(slot)}`);
                await a.store.meals.addDishes(slot, [dishId]);
                await place(slot, dishId);
                break;
              }
              case 5: {
                const ids = [...meals].sort(([, one], [, two]) =>
                  one.name.localeCompare(two.name),
                );
                if (ids.length === 0 || random(2) === 0) break;
                const [id, planned] = pick(ids);
                const slot = slots.find(
                  (one) => rowIn(one, planned.dishId) === id,
                )!;
                say(`${when} A take out ${planned.name} ${nameOf(slot)}`);
                await a.store.meals.removeDish(slot, planned.dishId);
                lastPlace.set(planned, id);
                leftByMove.delete(id);
                meals.delete(id);
                break;
              }
              default:
                await actOnList(a, meals);
            }
            if (order === "B first" && random(8) > 0) continue;
            // A request or its answer may be lost.
            switch (random(6)) {
              case 0:
                say("   A sync, answer lost");
                await a.syncAndLoseAnswer();
                mealsOnServer = new Map(meals);
                break;
              case 1:
                say("   A request lost");
                break;
              case 2:
                say("   A push, no pull");
                a.pullsFail = true;
                await a.engine.sync();
                a.pullsFail = false;
                mealsOnServer = new Map(meals);
                break;
              default:
                say("   A sync");
                await a.sync();
                mealsOnServer = new Map(meals);
            }
          }
          for (const device of order === "A first" ? [a, b] : [b, a]) {
            await device.sync();
          }
          await converge();

          const shownAs = (value: Gestures) => {
            const full = {
              checked: (value.checked as boolean) ?? false,
              checkedAt: (value.checkedAt as string) ?? null,
              notUrgent: (value.notUrgent as boolean) ?? null,
              notUrgentAt: (value.notUrgentAt as string) ?? null,
              removed: (value.removed as boolean) ?? null,
              removedAt: (value.removedAt as string) ?? null,
            };
            return {
              checked: full.checked,
              notUrgent: isNotUrgent(full),
              removed: isRemoved(full),
            };
          };
          const problems: unknown[] = [];
          const outcomes = await journalOutcomes();
          if (outcomes.rejected) problems.push({ outcomes });
          if ((await countConflicts(a.db)) > 0) {
            problems.push({ conflicts: await countConflicts(a.db) });
          }
          // No dish planned again after a move: the server wrote nothing of its
          // own on their articles (ticket #198).
          const { rows: written } = await database.client.query(
            "select 1 from sync_journal where reason is not null",
          );
          if (!isPlannedAgain && written.length > 0) {
            problems.push({ written: written.length });
          }
          const live = (await liveRows(a)).map(({ id }) => id).sort();
          if (
            JSON.stringify(live) !== JSON.stringify([...meals.keys()].sort())
          ) {
            problems.push("not the same meals");
          }
          const rows = await stateRows(a);
          for (const [id, { name, mates, gestures, store }] of meals) {
            const articles = new Set([...gestures.keys(), ...store.keys()]);
            for (const row of rows) {
              if (row.mealDishId === id) articles.add(articleOf(row));
            }
            for (const article of articles) {
              const expected = gestures.get(article) ?? {};
              const row = rows.find(
                (found) =>
                  found.mealDishId === id && articleOf(found) === article,
              );
              let possible = [expected];
              for (const done of inShop) {
                if (done.article !== article || !mates.has(done.planned))
                  continue;
                possible = possible.flatMap((one) => {
                  const other = { ...one };
                  for (const [mark, time] of GROUPS) {
                    const made = done.gestures[time] as string | undefined;
                    if (made === undefined) continue;
                    if (made < ((one[time] as string) ?? "")) continue;
                    other[mark] = done.gestures[mark];
                    other[time] = made;
                  }
                  return JSON.stringify(other) === JSON.stringify(one)
                    ? [one]
                    : [one, other];
                });
              }
              const real = JSON.stringify(shownAs({ ...row }));
              if (
                !possible.some((one) => JSON.stringify(shownAs(one)) === real)
              ) {
                problems.push({
                  name,
                  article: article.slice(0, 4),
                  expected,
                  row,
                });
              }
              const [storeId, overridden] = store.get(article) ?? [null, false];
              if (
                !isMixed &&
                ((row?.storeId ?? null) !== storeId ||
                  (row?.storeOverridden ?? false) !== overridden)
              ) {
                problems.push({
                  name,
                  article: article.slice(0, 4),
                  storeId,
                  row,
                });
              }
            }
          }
          expect(problems, steps.join("\n")).toEqual([]);
        },
      );
    });
  });
});

describe("a version set aside, sorted before its author knows (ticket #185)", () => {
  const rename = (device: Device, dishId: string, name: string) =>
    write(device.db, (tx) => tx.update("dishes", dishId, { name }));

  /** Both rename the dish offline; the name of A reaches the server first. */
  async function renamedByBoth(): Promise<string> {
    const dishId = await newDish(a, "Gratin");
    await converge();
    await rename(a, dishId, "Gratin de A");
    await rename(b, dishId, "Gratin de B");
    await a.sync();
    return dishId;
  }

  async function loseAnswer(device: Device): Promise<void> {
    device.beforePushAnswer = () =>
      Promise.reject(new TypeError("Failed to fetch"));
    await device.engine.sync();
    expect(device.engine.getState().status).toBe("offline");
  }

  async function sortOnA(choice: ResolutionChoice): Promise<void> {
    await a.sync();
    const [conflict] = await listConflicts(a.db);
    await resolveConflict(
      a.db,
      { table: conflict!.table, rowId: conflict!.row.id },
      choice,
      { today: WEEK },
    );
    await a.sync();
  }

  /** The next name of B is on both devices, next to the one A kept. */
  async function expectToSort(dishId: string, kept: string): Promise<void> {
    await converge();
    for (const device of [a, b]) {
      expect(await listConflicts(device.db)).toMatchObject([
        {
          kind: "edit",
          row: { name: "Gratin de B, corrigé" },
          original: { id: dishId, name: kept },
          byName: "Bob",
        },
      ]);
    }
  }

  const CHOICES = [
    { choice: "keepCurrent", kept: "Gratin de A" },
    { choice: "keepOther", kept: "Gratin de B" },
  ] as const;

  it.each(CHOICES)(
    "the answer was lost, then B renames again ($choice)",
    async ({ choice, kept }) => {
      const dishId = await renamedByBoth();
      await loseAnswer(b);
      await sortOnA(choice);

      await rename(b, dishId, "Gratin de B, corrigé");

      await expectToSort(dishId, kept);
    },
  );

  it.each(CHOICES)(
    "the answer was lost, and B renames again while it asks a second time ($choice)",
    async ({ choice, kept }) => {
      const dishId = await renamedByBoth();
      await loseAnswer(b);
      await sortOnA(choice);

      b.beforePushAnswer = async () => {
        await rename(b, dishId, "Gratin de B, corrigé");
      };

      await expectToSort(dishId, kept);
    },
  );

  it.each(CHOICES)(
    "the answer is only slow, and B renames again meanwhile ($choice)",
    async ({ choice, kept }) => {
      const dishId = await renamedByBoth();
      b.beforePushAnswer = async () => {
        await rename(b, dishId, "Gratin de B, corrigé");
      };
      b.pushesBeforeFailure = 1;
      await b.engine.sync();
      b.pushesBeforeFailure = null;
      await sortOnA(choice);

      await expectToSort(dishId, kept);
    },
  );

  it("the answer is only slow, and B renames twice, A having renamed the copy: one card for B, neither name overwritten", async () => {
    const dishId = await renamedByBoth();
    b.beforePushAnswer = async () => {
      await rename(b, dishId, "Gratin de B, corrigé");
      await rename(b, dishId, "Gratin de B, encore corrigé");
    };
    b.pushesBeforeFailure = 1;
    await b.engine.sync();
    b.pushesBeforeFailure = null;
    await a.sync();
    const [conflict] = await listConflicts(a.db);
    await rename(a, conflict!.row.id, "Autre gratin, dit A");
    await a.sync();

    await converge();

    const names = (await b.db.dishes.toArray()).map((dish) => dish.name);
    expect(names.sort()).toEqual([
      "Autre gratin, dit A",
      "Gratin de A",
      "Gratin de B, encore corrigé",
    ]);
    expect(await countConflicts(b.db)).toBe(2);
  });

  it("B renames while it receives the name of A, then deletes the dish before its answer comes: kept, flagged", async () => {
    const dishId = await newDish(a, "Gratin");
    await converge();
    await rename(a, dishId, "Gratin de A");
    await a.sync();
    // The row of A comes in under the name B has just given.
    b.beforePullAnswer = async () => {
      await rename(b, dishId, "Gratin de B");
    };
    await b.engine.sync();
    expect(await b.db.dishes.get(dishId)).toMatchObject({
      name: "Gratin de B",
    });
    b.beforePushAnswer = async () => {
      await b.store.dishes.remove(dishId, { today: WEEK });
    };

    await converge();

    for (const device of [a, b]) {
      expect(await device.db.dishes.get(dishId)).toMatchObject({
        name: "Gratin de A",
        deletedAt: null,
        conflictKind: "delete",
      });
      expect(await countConflicts(device.db)).toBe(2);
    }
  });

  it("the answer was lost, A keeps both and renames the copy, and B renames again while it asks a second time: neither name is overwritten", async () => {
    const dishId = await renamedByBoth();
    await loseAnswer(b);
    await sortOnA("keepBoth");
    const copy = (await a.db.dishes.toArray()).find(
      (dish) => dish.name === "Gratin de B",
    )!;
    await rename(a, copy.id, "Autre gratin, dit A");
    await a.sync();

    b.beforePushAnswer = async () => {
      await rename(b, dishId, "Gratin de B, corrigé");
    };
    await converge();

    const names = (await b.db.dishes.toArray()).map((dish) => dish.name);
    expect(names.sort()).toEqual([
      "Autre gratin, dit A",
      "Gratin de A",
      "Gratin de B, corrigé",
    ]);
    expect(await countConflicts(b.db)).toBe(1);
  });

  it("a copy of a copy shows in the form of the dish, which keeps it when it is saved", async () => {
    const dishId = await a.store.dishes.save({
      name: "Tarte",
      categoryIds: [],
      ingredients: [{ label: "Pommes", defaultStoreId: null }],
    });
    await converge();
    const [line] = await a.db.dishIngredients.toArray();
    const relabel = (device: Device, id: string, label: string) =>
      write(device.db, (tx) => tx.update("dishIngredients", id, { label }));
    await relabel(a, line!.id, "Pommes de A");
    await relabel(b, line!.id, "Pommes de B");
    await a.sync();
    await loseAnswer(b);
    await a.sync();
    const [conflict] = await listConflicts(a.db);
    await relabel(a, conflict!.row.id, "Poires, dit A");
    await a.sync();
    await relabel(b, line!.id, "Pommes de B, corrigé");
    await converge();

    const dish = selectDishes(await readSnapshot(a.db)).find(
      (view) => view.id === dishId,
    )!;
    const labels = ["Pommes de A", "Poires, dit A", "Pommes de B, corrigé"];
    expect(dish.ingredients.map((row) => row.label)).toEqual(labels);
    await a.store.dishes.save({
      id: dishId,
      name: "Tarte fine",
      categoryIds: [],
      ingredients: dish.ingredients,
    });
    await converge();

    const kept = (await b.db.dishIngredients.toArray()).filter(
      (row) => row.deletedAt === null,
    );
    expect(kept.map((row) => row.label).sort()).toEqual(labels.sort());
    expect(await countConflicts(b.db)).toBe(2);
  });

  it("a note already flagged, set aside, then taken out and written again before the answer comes: still to be sorted", async () => {
    const id = (await a.store.meals.addRemark(DINNER, "4 personnes"))!;
    await converge();
    // Taken out on one side, changed on the other: kept, flagged.
    await a.store.meals.removeRemark(id);
    await b.store.meals.changeRemark(id, "5 personnes");
    await converge();
    await a.store.meals.changeRemark(id, "6 personnes");
    await b.store.meals.changeRemark(id, "7 personnes");
    await a.sync();
    b.beforePushAnswer = async () => {
      await b.store.meals.removeRemark(id);
      await b.store.meals.addRemark(DINNER, "8 personnes");
    };

    await converge();

    const outcomes = await journalOutcomes();
    expect(outcomes.rejected ?? 0).toBe(0);
    expect(await a.db.mealRemarks.get(id)).toMatchObject({
      label: "6 personnes",
      deletedAt: null,
    });
    expect(
      (await listConflicts(a.db)).map(({ kind, row }) => [
        kind,
        "label" in row ? row.label : null,
      ]),
    ).toContainEqual(["edit", "8 personnes"]);
  });

  it("known limit, a phone not updated yet: only what it does while it asks a second time is still lost", async () => {
    const dishId = await renamedByBoth();
    await loseAnswer(b);
    await sortOnA("keepCurrent");
    b.beforePushAnswer = async () => {
      await rename(b, dishId, "Gratin de B, corrigé");
    };
    b.pushesBeforeFailure = 1;
    await b.engine.sync();
    b.pushesBeforeFailure = null;
    // The code of before gave the gesture it sends to the copy the version
    // of the copy it had just received, as if B had seen it sorted.
    const [waiting] = await b.db.mutations.toArray();
    const copy = (await b.db.dishes.get(waiting!.rowId))!;
    expect(copy).toMatchObject({ conflictOf: dishId });
    await b.db.mutations.update(waiting!.seq, {
      baseVersion: copy.serverVersion!,
    });

    await converge();

    expect(await countConflicts(b.db)).toBe(0);
    expect(await b.db.dishes.get(dishId)).toMatchObject({
      name: "Gratin de A",
    });
    expect(await b.db.dishes.get(copy.id)).toMatchObject({
      name: "Gratin de B, corrigé",
      deletedAt: expect.any(String) as string,
    });

    // Its next gesture on the row is an ordinary one: nothing else is lost.
    await rename(b, dishId, "Gratin de B, enfin");
    await converge();
    expect(await a.db.dishes.get(dishId)).toMatchObject({
      name: "Gratin de B, enfin",
    });
  });
});

describe("the form of a dish left open while the other device changes it (ticket #190)", () => {
  const LINK = "https://recettes.example.test/gratin";
  const [cold, oven] = ["Froid", "Four"];

  let dishId: string;
  let categoryIds: Record<string, string>;
  let market: string;
  /** The form of B, for what is done before it is saved. */
  let before: DishView;

  beforeEach(async () => {
    categoryIds = {
      [cold]: await a.store.categories.create({ label: "Très froid" }),
      [oven]: await a.store.categories.create({ label: "Au four" }),
    };
    market = await a.store.stores.create({ label: "Marché" });
    dishId = await a.store.dishes.save({
      name: "Gratin",
      categoryIds: [categoryIds[cold]!],
      ingredients: ["Lait", "Ail", "Sel"].map((label) => ({
        label,
        defaultStoreId: null,
      })),
    });
    await converge();
  });

  /** The dish as a form opened on this device shows it. */
  async function open(device: Device): Promise<DishView> {
    return selectDish(await readSnapshot(device.db), dishId)!;
  }

  type Line = DishInput["ingredients"][number];
  type Change = (input: DishInput) => Partial<DishInput>;
  const line = (label: string): Line => ({ label, defaultStoreId: null });
  const relabel =
    (from: string, to: string): Change =>
    ({ ingredients }) => ({
      ingredients: ingredients.map((row) =>
        row.label === from ? { ...row, label: to } : row,
      ),
    });
  const without =
    (label: string): Change =>
    ({ ingredients }) => ({
      ingredients: ingredients.filter((row) => row.label !== label),
    });
  const adding =
    (label: string): Change =>
    ({ ingredients }) => ({
      ingredients: [...ingredients, line(label)],
    });
  const ordered =
    (...labels: string[]): Change =>
    ({ ingredients }) => ({
      ingredients: labels.map((label) =>
        ingredients.find((row) => row.label === label)!,
      ),
    });

  /** Saves a form: all it shows, with what was changed in it. */
  async function save(device: Device, opened: DishView, change: Change) {
    const input: DishInput = {
      id: opened.id,
      name: opened.name,
      course: opened.course,
      recipeUrl: opened.recipeUrl,
      categoryIds: opened.categories.map((category) => category.id),
      ingredients: opened.ingredients.map((row) => ({
        id: row.id,
        label: row.label,
        defaultStoreId: row.defaultStore?.id ?? null,
      })),
    };
    await device.store.dishes.save({ ...input, ...change(input) }, opened);
  }

  /** What both devices end up with. */
  async function outcome() {
    await converge();
    const view = selectDish(await readSnapshot(b.db), dishId);
    return {
      name: view?.name,
      link: view?.recipeUrl ?? null,
      categories: view?.categories.map((category) => category.label),
      lines: view?.ingredients.map((row) => row.label),
      cards: (await listConflicts(b.db))
        .map(({ kind, row }) => {
          if ("name" in row) return `${kind} ${row.name}`;
          return `${kind} ${"label" in row ? row.label : "link"}`;
        })
        .sort(),
    };
  }

  const setLink: Change = () => ({ recipeUrl: LINK });
  const UNTOUCHED = {
    name: "Gratin",
    link: null as string | null,
    categories: ["Très froid"],
    lines: ["Lait", "Ail", "Sel"],
    cards: [] as string[],
  };

  const CASES: {
    name: string;
    byA: Change | "delete";
    byB: Change | "delete";
    expected: Partial<typeof UNTOUCHED> | { deleted: true };
  }[] = [
    {
      name: "A renames the dish and adds a line, B sets the link: all kept",
      byA: (input) => ({ ...adding("Sucre")(input), name: "Gratin A" }),
      byB: setLink,
      expected: {
        name: "Gratin A",
        link: LINK,
        lines: ["Lait", "Ail", "Sel", "Sucre"],
      },
    },
    {
      name: "A changes the categories, B sets the link: all kept",
      byA: () => ({ categoryIds: [categoryIds[oven]!] }),
      byB: setLink,
      expected: { link: LINK, categories: ["Au four"] },
    },
    {
      name: "A sets the link, B renames: both kept",
      byA: setLink,
      byB: () => ({ name: "Gratin B" }),
      expected: { name: "Gratin B", link: LINK },
    },
    {
      name: "both rename the dish: a card",
      byA: () => ({ name: "Gratin A" }),
      byB: () => ({ name: "Gratin B" }),
      expected: { name: "Gratin A", cards: ["edit Gratin B"] },
    },
    {
      name: "A renames the dish, B saves without a change: the name of A",
      byA: () => ({ name: "Gratin A" }),
      byB: () => ({}),
      expected: { name: "Gratin A" },
    },
    {
      name: "A renames a line, B sets the link: both kept",
      byA: relabel("Ail", "Ail A"),
      byB: setLink,
      expected: { link: LINK, lines: ["Lait", "Ail A", "Sel"] },
    },
    {
      name: "both rename a line: a card",
      byA: relabel("Ail", "Ail A"),
      byB: relabel("Ail", "Ail B"),
      expected: {
        lines: ["Lait", "Ail A", "Ail B", "Sel"],
        cards: ["edit Ail B"],
      },
    },
    {
      name: "A renames a line, B deletes it: kept, with a card",
      byA: relabel("Ail", "Ail A"),
      byB: without("Ail"),
      expected: { lines: ["Lait", "Ail A", "Sel"], cards: ["delete Ail A"] },
    },
    {
      name: "A deletes a line, B sets the link: saved, the line stays deleted",
      byA: without("Ail"),
      byB: setLink,
      expected: { link: LINK, lines: ["Lait", "Sel"] },
    },
    {
      name: "A deletes a line, B renames it: it comes back, with a card",
      byA: without("Ail"),
      byB: relabel("Ail", "Ail B"),
      expected: { lines: ["Lait", "Ail B", "Sel"], cards: ["delete Ail B"] },
    },
    {
      name: "A deletes the dish, B sets the link: kept, with a card",
      byA: "delete",
      byB: setLink,
      expected: { link: LINK, cards: ["delete Gratin"] },
    },
    {
      name: "A deletes the dish, B adds a line: kept, with a card",
      byA: "delete",
      byB: adding("Poivre"),
      expected: {
        lines: ["Lait", "Ail", "Sel", "Poivre"],
        cards: ["delete Gratin"],
      },
    },
    {
      name: "A deletes the dish, B saves without a change: deleted",
      byA: "delete",
      byB: () => ({}),
      expected: { deleted: true },
    },
    {
      name: "A renames the dish, B deletes it from its form: kept, with a card",
      byA: () => ({ name: "Gratin A" }),
      byB: "delete",
      expected: { name: "Gratin A", cards: ["delete Gratin A"] },
    },
    {
      name: "A adds a line, B deletes the dish from its form: kept, with a card",
      byA: adding("Sucre"),
      byB: "delete",
      expected: {
        lines: ["Lait", "Ail", "Sel", "Sucre"],
        cards: ["delete Gratin"],
      },
    },
    {
      name: "A changes nothing, B deletes the dish from its form: deleted",
      byA: () => ({}),
      byB: "delete",
      expected: { deleted: true },
    },
  ];

  async function act(
    device: Device,
    opened: DishView,
    change: Change | "delete",
  ): Promise<void> {
    if (change !== "delete") return save(device, opened, change);
    await device.store.dishes.remove(dishId, { today: WEEK, opened });
  }

  // Received while the form was open or not, what A did gives the same: B
  // had not seen it.
  describe.each([
    { when: "received while the form was open", received: true },
    { when: "not received yet", received: false },
  ])("$when", ({ received }) => {
    it.each(CASES)("$name", async ({ byA, byB, expected }) => {
      const opened = await open(b);
      await act(a, await open(a), byA);
      await a.sync();
      if (received) await b.sync();

      await act(b, opened, byB);

      const { cards, ...rest } = await outcome();
      if ("deleted" in expected) {
        expect(rest.name).toBeUndefined();
        expect(cards).toEqual([]);
      } else {
        expect({ ...rest, cards }).toEqual({ ...UNTOUCHED, ...expected });
      }
    });
  });

  it("keeps the order of A and that of B when each moves its own lines", async () => {
    const opened = await open(b);
    await save(a, await open(a), ordered("Sel", "Lait", "Ail"));
    await a.sync();
    await b.sync();
    await save(b, opened, ordered("Ail", "Lait", "Sel"));

    expect(await outcome()).toEqual({
      ...UNTOUCHED,
      lines: ["Sel", "Ail", "Lait"],
    });
  });

  it("puts a line B adds after the one A added meanwhile", async () => {
    const opened = await open(b);
    await save(a, await open(a), adding("Sucre"));
    await a.sync();
    await b.sync();
    await save(b, opened, adding("Poivre"));

    await converge();
    const rows = await b.db.dishIngredients.toArray();
    // Two lines at one place would be in the order of their identifiers.
    expect(
      Object.fromEntries(rows.map((row) => [row.label, row.position])),
    ).toEqual({ Lait: 1, Ail: 2, Sel: 3, Sucre: 4, Poivre: 5 });
  });

  it("does not bring back a line A deleted because B moved it", async () => {
    const opened = await open(b);
    await save(a, await open(a), without("Sel"));
    await a.sync();
    await b.sync();
    await save(b, opened, ordered("Sel", "Lait", "Ail"));

    expect(await outcome()).toEqual({ ...UNTOUCHED, lines: ["Lait", "Ail"] });
  });

  it("does not take the store of a line away when that store was deleted", async () => {
    await save(a, await open(a), ({ ingredients }) => ({
      ingredients: ingredients.map((row) => ({
        ...row,
        defaultStoreId: market,
      })),
    }));
    await converge();
    await a.store.stores.remove(market);
    await converge();
    await save(b, await open(b), setLink);
    await converge();

    const rows = await a.db.dishIngredients.toArray();
    expect(rows.map((row) => row.defaultStoreId)).toEqual(
      rows.map(() => market),
    );
  });

  it.each([{ received: true }, { received: false }])(
    "keeps a category B adds, with a card, when A added then removed it (received: $received)",
    async ({ received }) => {
      const opened = await open(b);
      const both = () => ({ categoryIds: Object.values(categoryIds) });
      await save(a, await open(a), both);
      await a.sync();
      await save(a, await open(a), () => ({
        categoryIds: [categoryIds[cold]!],
      }));
      await a.sync();
      if (received) await b.sync();
      await save(b, opened, both);

      const { categories, cards } = await outcome();
      expect(categories).toContain("Au four");
      expect(cards).toEqual(["delete link"]);
    },
  );

  // B renames the dish while the name of A is on its way: the form opens on
  // the pending name of B, over a version B never saw.
  it("knows no more than the pending name it showed: the name of A is not overwritten", async () => {
    await save(a, await open(a), () => ({ name: "Gratin A" }));
    await a.sync();
    before = await open(b);
    b.beforePullAnswer = () => save(b, before, () => ({ name: "Gratin B" }));
    b.pushesBeforeFailure = 0;
    await b.engine.sync();
    b.pushesBeforeFailure = null;
    const opened = await open(b);
    expect(opened).toMatchObject({ name: "Gratin B", pending: true });
    await b.sync();

    await save(b, opened, () => ({ name: "Gratin B, corrigé" }));

    const { name, cards } = await outcome();
    expect(name).toBe("Gratin A");
    expect(cards).toContain("edit Gratin B, corrigé");
  });

  it("knows no more than the pending name of a line either, to delete the dish", async () => {
    await save(a, await open(a), relabel("Ail", "Ail A"));
    await a.sync();
    before = await open(b);
    b.beforePullAnswer = () => save(b, before, relabel("Ail", "Ail B"));
    b.pushesBeforeFailure = 0;
    await b.engine.sync();
    b.pushesBeforeFailure = null;
    const opened = await open(b);
    expect(opened.ingredients[1]).toMatchObject({ label: "Ail B" });
    await b.sync();

    await b.store.dishes.remove(dishId, { today: WEEK, opened });

    const { lines, cards } = await outcome();
    expect(lines).toEqual(["Lait", "Ail A", "Ail B", "Sel"]);
    expect(cards).toEqual(["delete Gratin", "edit Ail B"]);
  });

  it.each([
    {
      what: "a line, renamed in the form",
      remove: () => save(b, before, without("Ail")),
      change: relabel("Ail", "Ail B"),
      expected: { lines: ["Lait", "Ail B", "Sel"] },
    },
    {
      what: "the dish, given a link in the form",
      remove: () => b.store.dishes.remove(dishId, { today: WEEK }),
      change: setLink,
      expected: { link: LINK },
    },
    {
      what: "the dish, given a line in the form",
      remove: () => b.store.dishes.remove(dishId, { today: WEEK }),
      change: adding("Poivre"),
      expected: { lines: ["Lait", "Ail", "Sel", "Poivre"] },
    },
  ])(
    "brings back, without a card, what the same phone deleted in another tab: $what",
    async ({ remove, change, expected }) => {
      before = await open(b);
      await remove();
      await b.sync();

      await save(b, before, change);

      // At once on this phone, then on both.
      expect(await open(b)).not.toBeNull();
      expect(await outcome()).toEqual({ ...UNTOUCHED, ...expected });
    },
  );

  describe.each([{ received: true }, { received: false }])(
    "A made the same change, then deleted (received: $received)",
    ({ received }) => {
      it("a line: it comes back, with a card", async () => {
        const opened = await open(b);
        await save(a, await open(a), relabel("Ail", "Ail rose"));
        await save(a, await open(a), without("Ail rose"));
        await a.sync();
        if (received) await b.sync();
        await save(b, opened, relabel("Ail", "Ail rose"));

        expect(await outcome()).toEqual({
          ...UNTOUCHED,
          lines: ["Lait", "Ail rose", "Sel"],
          cards: ["delete Ail rose"],
        });
      });

      it("the dish: it is kept, with a card", async () => {
        const opened = await open(b);
        await save(a, await open(a), setLink);
        await a.store.dishes.remove(dishId, { today: WEEK });
        await a.sync();
        if (received) await b.sync();
        await save(b, opened, setLink);

        expect(await outcome()).toEqual({
          ...UNTOUCHED,
          link: LINK,
          cards: ["delete Gratin"],
        });
      });

      it("the dish, B only taking a line out: it stays deleted", async () => {
        const opened = await open(b);
        await a.store.dishes.remove(dishId, { today: WEEK });
        await a.sync();
        if (received) await b.sync();
        await save(b, opened, without("Ail"));

        const { name, cards } = await outcome();
        expect(name).toBeUndefined();
        expect(cards).toEqual([]);
      });
    },
  );

  it("makes no card for a name of A that B saw, over a link of B not sent yet", async () => {
    await save(a, await open(a), () => ({ name: "Gratin A" }));
    await a.sync();
    const opened = await open(b);
    await b.sync();
    await save(b, opened, setLink);
    const reopened = await open(b);
    expect(reopened).toMatchObject({ name: "Gratin A", pending: true });

    await save(b, reopened, () => ({ name: "Gratin A au four" }));

    expect(await outcome()).toEqual({
      ...UNTOUCHED,
      name: "Gratin A au four",
      link: LINK,
    });
  });

  it("makes no card for a line A changed long ago, over a change of B not sent yet", async () => {
    await save(a, await open(a), relabel("Ail", "Ail A"));
    await converge();
    await save(b, await open(b), setLink);
    b.beforePushAnswer = async () => {
      await save(b, await open(b), () => ({ course: "dessert" }));
    };
    b.pushesBeforeFailure = 1;
    await b.engine.sync();
    b.pushesBeforeFailure = null;
    const opened = await open(b);
    expect(opened.pending).toBe(true);

    await b.store.dishes.remove(dishId, { today: WEEK, opened });

    const { name, cards } = await outcome();
    expect(name).toBeUndefined();
    expect(cards).toEqual([]);
  });
});

describe("a small form left open while the other device changes its row (ticket #190)", () => {
  interface SmallForm {
    what: string;
    table:
      | "categories"
      | "stores"
      | "mealNotes"
      | "regularItems"
      | "shoppingItems"
      | "dishes";
    column: "label" | "name" | "recipeUrl";
    /** What it opens with, then what each writes there. */
    texts: [opened: string, byA: string, byB: string];
    create: (store: LocalStore, text: string) => Promise<unknown>;
    /** The row as the form shows it. */
    shown: (snapshot: Snapshot) => ({ id: string } & Opened) | undefined;
    /** Writes the text; without `opened`, with nothing of a form open. */
    change: (
      store: LocalStore,
      id: string,
      text: string,
      opened?: Opened,
    ) => Promise<unknown>;
    remove: (store: LocalStore, id: string) => Promise<unknown>;
  }

  const [LINK, LINK_A, LINK_B] = ["", "-a", "-b"].map(
    (end) => `https://recettes.example.test/tian${end}`,
  ) as [string, string, string];
  const tian = (snapshot: Snapshot) => selectDishes(snapshot)[0];
  const saveTian = (store: LocalStore, name: string, recipeUrl?: string) =>
    store.dishes.save({ name, recipeUrl, categoryIds: [], ingredients: [] });

  const FORMS: SmallForm[] = [
    {
      what: "a category",
      table: "categories",
      column: "label",
      texts: ["Grillades", "Grillades A", "Grillades B"],
      create: (store, label) => store.categories.create({ label }),
      shown: (snapshot) =>
        selectCategories(snapshot).find(({ label }) =>
          label.startsWith("Grillades"),
        ),
      change: (store, id, label, opened) =>
        store.categories.update(id, { label }, opened),
      remove: (store, id) => store.categories.remove(id),
    },
    {
      what: "a store",
      table: "stores",
      column: "label",
      texts: ["Halles", "Halles A", "Halles B"],
      create: (store, label) => store.stores.create({ label }),
      shown: (snapshot) => selectStores(snapshot)[0],
      change: (store, id, label, opened) =>
        store.stores.rename(id, label, opened),
      remove: (store, id) => store.stores.remove(id),
    },
    {
      what: "a free text",
      table: "mealNotes",
      column: "label",
      texts: ["Restaurant", "Restaurant A", "Restaurant B"],
      create: (store, label) => store.meals.addNote(DINNER, label),
      shown: (snapshot) => {
        const [item] = selectMeals(snapshot, WEEK)[0]!.items.dinner;
        return item?.kind === "note"
          ? { id: item.note.id, seen: item.seen }
          : undefined;
      },
      change: (store, id, label, opened) =>
        store.meals.renameNote(id, label, opened),
      remove: (store, id) => store.meals.removeNote(id),
    },
    {
      what: "a regular item",
      table: "regularItems",
      column: "label",
      texts: ["Lait", "Lait A", "Lait B"],
      create: (store, label) =>
        store.regularItems.create({ label, storeId: null }),
      shown: (snapshot) => selectRegularItems(snapshot)[0],
      change: (store, id, label, opened) =>
        store.regularItems.update(id, { label }, opened),
      remove: (store, id) => store.regularItems.remove(id),
    },
    {
      what: "an article of the list",
      table: "shoppingItems",
      column: "label",
      texts: ["Piles", "Piles A", "Piles B"],
      create: (store, label) =>
        store.shopping.addItem({ label, storeId: null }),
      shown: (snapshot) =>
        selectShoppingList(snapshot, WEEK).lines[0]?.manualItem ?? undefined,
      change: (store, id, label, opened) =>
        store.shopping.updateItem(id, { label }, opened),
      remove: (store, id) => store.shopping.removeItem(id),
    },
    {
      what: "the name in the table of dishes",
      table: "dishes",
      column: "name",
      texts: ["Tian", "Tian A", "Tian B"],
      create: (store, name) => saveTian(store, name),
      shown: tian,
      change: (store, id, name, opened) =>
        store.dishes.change(id, { name }, opened as DishView | undefined),
      remove: (store, id) => store.dishes.remove(id, { today: WEEK }),
    },
    {
      what: "the link in the table of dishes",
      table: "dishes",
      column: "recipeUrl",
      texts: [LINK, LINK_A, LINK_B],
      create: (store, link) => saveTian(store, "Tian", link),
      shown: tian,
      change: (store, id, recipeUrl, opened) =>
        store.dishes.change(id, { recipeUrl }, opened as DishView | undefined),
      remove: (store, id) => store.dishes.remove(id, { today: WEEK }),
    },
  ];

  describe.each(FORMS)("$what", (form) => {
    const { table, column, texts, create, change, remove } = form;
    const [opened, byA, byB] = texts;

    const shownBy = async (device: Device) =>
      form.shown(await readSnapshot(device.db))!;

    /** The live texts and the conflicts, the same on both devices. */
    async function outcome() {
      await converge();
      const live = (await readDataset(b.db))[table]
        .filter((row) => row.deletedAt === null)
        .map((row) => (row as unknown as Record<string, unknown>)[column]);
      return {
        texts: live.filter((text) => texts.includes(text as string)).sort(),
        cards: (await listConflicts(b.db)).map(({ kind }) => kind),
      };
    }

    beforeEach(async () => {
      await create(a.store, opened);
      await converge();
    });

    describe.each([
      { when: "received while the form is open", received: true },
      { when: "not received yet", received: false },
    ])("the change of A $when", ({ received }) => {
      it("changed on both sides: a card, both texts kept", async () => {
        const form = await shownBy(b);
        await change(a.store, form.id, byA);
        await a.sync();
        if (received) await b.sync();
        await change(b.store, form.id, byB, form);

        expect(await outcome()).toEqual({ texts: [byA, byB], cards: ["edit"] });
      });

      it("deleted by A, changed by B: it stays, with a card", async () => {
        const form = await shownBy(b);
        await remove(a.store, form.id);
        await a.sync();
        if (received) await b.sync();
        await change(b.store, form.id, byB, form);

        expect(await outcome()).toEqual({ texts: [byB], cards: ["delete"] });
      });

      it("the same text on both sides: nothing to sort", async () => {
        const form = await shownBy(b);
        await change(a.store, form.id, byB);
        await a.sync();
        if (received) await b.sync();
        await change(b.store, form.id, byB, form);

        expect(await outcome()).toEqual({ texts: [byB], cards: [] });
      });
    });

    it("makes no card for a text of A that B saw", async () => {
      const { id } = await shownBy(b);
      await change(a.store, id, byA);
      await converge();
      await change(b.store, id, byB, await shownBy(b));

      expect(await outcome()).toEqual({ texts: [byB], cards: [] });
    });

    it("deleted by the same phone, then changed: it comes back without a card", async () => {
      const form = await shownBy(b);
      await remove(b.store, form.id);
      await change(b.store, form.id, byB, form);

      expect(await outcome()).toEqual({ texts: [byB], cards: [] });
    });

    it("opened again over a change not sent yet, that hides the one of A: a card", async () => {
      const form = await shownBy(b);
      await change(a.store, form.id, byA);
      await a.sync();
      // B writes while the text of A is on its way, then loses the network.
      b.beforePullAnswer = async () => {
        await change(b.store, form.id, byB, form);
        b.pushesBeforeFailure = 0;
      };
      await b.engine.sync();
      b.pushesBeforeFailure = null;
      expect(await b.db.table(table).get(form.id)).toMatchObject({
        [column]: byB,
        serverVersion: (await a.db.table(table).get(form.id)).serverVersion,
      });
      await change(b.store, form.id, opened, await shownBy(b));

      expect(await outcome()).toEqual({
        texts: [opened, byA].sort(),
        cards: ["edit"],
      });
    });
  });

  it.each([
    { name: "a category", received: true },
    { name: "a category", received: false },
    { name: "a store", received: true },
    { name: "a store", received: false },
  ])(
    "$name renamed by A (received: $received), deleted by B from a question asked before: a card",
    async ({ name, received }) => {
      const form = FORMS.find(({ what }) => what === name)!;
      const [first, byA] = form.texts;
      await form.create(a.store, first);
      await converge();
      const asked = form.shown(await readSnapshot(b.db))!;
      await form.change(a.store, asked.id, byA);
      await a.sync();
      if (received) await b.sync();
      await b.store[form.table as "categories" | "stores"].remove(
        asked.id,
        asked,
      );

      await converge();
      expect(await a.db.table(form.table).get(asked.id)).toMatchObject({
        label: byA,
        deletedAt: null,
        conflictKind: "delete",
      });
    },
  );

  it.each([
    { theirs: null, cards: [], links: [LINK] },
    { theirs: LINK_A, cards: ["edit"], links: [LINK, LINK_A] },
  ])(
    "a link taken off by B, sent, then put back over $theirs",
    async ({ theirs, cards, links }) => {
      const id = await saveTian(a.store, "Tian", LINK);
      await converge();
      const shown = tian(await readSnapshot(b.db))!;
      await b.store.dishes.change(id, { recipeUrl: null }, shown);
      await converge();
      if (theirs !== null) {
        await a.store.dishes.change(id, { recipeUrl: theirs });
        await converge();
      }
      await b.store.dishes.change(id, { recipeUrl: LINK }, shown);

      await converge();
      expect(
        selectDishes(await readSnapshot(a.db))
          .map(({ recipeUrl }) => recipeUrl)
          .sort(),
      ).toEqual(links);
      expect((await listConflicts(a.db)).map(({ kind }) => kind)).toEqual(
        cards,
      );
    },
  );

  it("a hue changed by B and a name by A are both kept", async () => {
    const id = await a.store.categories.create({
      label: "Grillades",
      color: "sky",
    });
    await converge();
    const opened = selectCategories(await readSnapshot(b.db)).find(
      (category) => category.id === id,
    )!;
    await a.store.categories.update(id, { label: "Grillades A" });
    await converge();
    await b.store.categories.update(id, { color: "plum" }, opened);

    await converge();
    expect(await a.db.categories.get(id)).toMatchObject({
      label: "Grillades A",
      color: "plum",
      conflictKind: null,
    });
  });

  it("a category put by B on a dish A deleted brings the dish back; one taken off does not", async () => {
    const category = await a.store.categories.create({ label: "Grillades" });
    const [added, removed] = await Promise.all(
      ["Tian", "Gratin"].map((name) =>
        a.store.dishes.save({
          name,
          categoryIds: name === "Gratin" ? [category] : [],
          ingredients: [],
        }),
      ),
    );
    await converge();
    const snapshot = await readSnapshot(b.db);
    const shown = (id: string) => selectDish(snapshot, id)!;
    await a.store.dishes.remove(added!, { today: WEEK });
    await a.store.dishes.remove(removed!, { today: WEEK });
    await converge();

    await b.store.dishes.change(
      added!,
      { addCategoryIds: [category] },
      shown(added!),
    );
    await b.store.dishes.change(
      removed!,
      { removeCategoryIds: [category] },
      shown(removed!),
    );

    await converge();
    expect(
      selectDishes(await readSnapshot(a.db)).map(({ name, categories }) => ({
        name,
        categories: categories.map(({ label }) => label),
      })),
    ).toEqual([{ name: "Tian", categories: ["Grillades"] }]);
    expect((await listConflicts(a.db)).map(({ kind }) => kind)).toEqual([
      "delete",
    ]);
  });
});

describe("a dish merged into another (ticket #275)", () => {
  let old: string;
  let kept: string;

  const save = (name: string, ...labels: string[]) =>
    a.store.dishes.save({
      name,
      categoryIds: [],
      ingredients: labels.map((label) => ({ label, defaultStoreId: null })),
    });
  const merge = (device: Device, dishId: string, keptId: string) =>
    mergeDish(device.db, dishId, keptId, { now: () => new Date(device.time) });
  const shown = async (device: Device, { date, slot }: MealRef) =>
    selectMeals(await readSnapshot(device.db), date, 1)[0][slot].map(
      (entry) => entry.dish.name,
    );
  const lineOf = async (device: Device, label: string) =>
    selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
      (line) => line.label === label,
    );
  const LUNCH = { date: WEEK, slot: "lunch" } as const;

  beforeEach(async () => {
    old = await save("Gratin dauphinois", "Crème", "Muscade");
    kept = await save("Gratin", "Crème", "Pommes de terre");
    await a.store.meals.addDishes(DINNER, [old]);
    await converge();
  });

  it("takes every meal with it on both, the one the other added meanwhile too", async () => {
    await merge(a, old, kept);
    expect(await countPendingMutations(a.db)).toBe(2);
    await b.store.meals.addDishes(LUNCH, [old]);

    await converge();
    for (const device of [a, b]) {
      expect(await shown(device, DINNER)).toEqual(["Gratin"]);
      expect(await shown(device, LUNCH)).toEqual(["Gratin"]);
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("keeps its meal moved by the other meanwhile", async () => {
    await merge(a, old, kept);
    await b.store.meals.move(DINNER, LUNCH);
    await converge();
    expect(await shown(a, DINNER)).toEqual([]);
    expect(await shown(a, LUNCH)).toEqual(["Gratin"]);
  });

  it("keeps what was bought in the shop, offline, for an article both have", async () => {
    await merge(a, old, kept);
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.shopping.setChecked((await lineOf(b, "Crème"))!, true);
    await b.store.shopping.setChecked((await lineOf(b, "Muscade"))!, true);

    await converge();
    for (const device of [a, b]) {
      expect(await lineOf(device, "Crème")).toMatchObject({ checked: true });
      expect(await lineOf(device, "Muscade")).toBe(undefined);
      expect(await lineOf(device, "Pommes de terre")).toMatchObject({
        checked: false,
      });
    }
  });

  it.each(["remove", "keep"] as const)(
    "comes back when the other changed it, its meals with the dish chosen: %s",
    async (choice) => {
      await merge(a, old, kept);
      await b.store.dishes.change(old, { name: "Gratin savoyard" });
      await converge();
      expect(await shown(a, DINNER)).toEqual(["Gratin savoyard"]);
      expect(await countConflicts(a.db)).toBe(1);

      await resolveConflict(b.db, { table: "dishes", rowId: old }, choice, {
        today: WEEK,
      });
      await converge();
      for (const device of [a, b]) {
        expect(await shown(device, DINNER)).toEqual([
          choice === "remove" ? "Gratin" : "Gratin savoyard",
        ]);
        expect(await countConflicts(device.db)).toBe(0);
      }
    },
  );

  it("known limit: both disappear when each phone merges the other way", async () => {
    await merge(a, old, kept);
    await merge(b, kept, old);
    await converge();
    for (const device of [a, b]) {
      expect(selectDishes(await readSnapshot(device.db))).toEqual([]);
      // The meals keep the name of the dish they were written for.
      expect(await shown(device, DINNER)).toEqual(["Gratin dauphinois"]);
      expect(await lineOf(device, "Crème")).toBe(undefined);
    }
  });

  it("comes back, to be sorted, when the other's change arrived while the household was asked", async () => {
    const opened = selectDish(await readSnapshot(a.db), old)!;
    await b.store.dishes.change(old, { name: "Gratin savoyard" });
    await b.sync();
    await a.sync();

    await a.store.dishes.merge(old, kept, opened);
    await converge();
    for (const device of [a, b]) {
      expect(await shown(device, DINNER)).toEqual(["Gratin savoyard"]);
      expect(await countConflicts(device.db)).toBe(1);
    }
  });

  it("is undone after it was sent: both phones are back as before", async () => {
    b.time = "2026-12-18T11:00:00.000Z";
    await b.store.shopping.setChecked((await lineOf(b, "Muscade"))!, true);
    await converge();
    const merged = await a.store.dishes.merge(old, kept);
    await converge();
    expect(await shown(b, DINNER)).toEqual(["Gratin"]);

    await a.store.dishes.undoMerge(merged!);
    await converge();
    for (const device of [a, b]) {
      expect(await shown(device, DINNER)).toEqual(["Gratin dauphinois"]);
      expect(await lineOf(device, "Muscade")).toMatchObject({ checked: true });
      expect(await countConflicts(device.db)).toBe(0);
    }
  });

  it("is seen by a device of the previous version once it is updated", async () => {
    await merge(a, old, kept);
    await converge();
    // What the previous version kept of the row it received.
    await b.db.dishes.update(old, { mergedInto: null });
    expect(await shown(b, DINNER)).toEqual(["Gratin dauphinois"]);
    // Version 17 of its database reads the server again.
    await b.db.meta.put({ key: REREAD_FROM, value: 0 });
    await b.sync();
    expect(await shown(b, DINNER)).toEqual(["Gratin"]);
  });
});

/**
 * A device gives up on a push that has no answer (ticket #322), and sends the
 * same mutations again. The server may have applied it, or receive it later:
 * whenever it does, nothing is written twice, nor written over.
 */
describe("a push the device gave up on, and sent again (ticket #322)", () => {
  // In the week shown: an article typed by hand and taken before it is hidden.
  const at = (time: string) => `${WEEK}T${time}:00.000Z`;
  const THURSDAY = { date: "2026-12-24", slot: "lunch" } as const;
  const FRIDAY = { date: "2026-12-25", slot: "lunch" } as const;

  const lineOf = async (device: Device, label: string) =>
    selectShoppingList(await readSnapshot(device.db), WEEK).lines.find(
      (line) => line.label === label,
    )!;
  const setChecked = async (device: Device, label: string, checked: boolean) =>
    device.store.shopping.setChecked(await lineOf(device, label), checked);
  const namesOf = async (device: Device) =>
    selectDishes(await readSnapshot(device.db))
      .map(({ name }) => name)
      .sort();

  /** Everything the server holds, its journal included. */
  async function serverState(): Promise<Record<string, unknown[]>> {
    const state: Record<string, unknown[]> = {};
    const tables = TABLE_NAMES.map((table) => TABLES[table].sqlName);
    for (const table of [...tables, "sync_journal"]) {
      const { rows } = await database.client.query(
        `select to_jsonb(content) as row from ${table} as content order by 1`,
      );
      state[table] = rows;
    }
    return state;
  }

  /**
   * The push arrives, and leaves the server exactly as it was. It is given the
   * answer of the first time: the device drops what it is told is refused.
   */
  async function arrivesForNothing(deliver: () => Promise<Response>) {
    const before = await serverState();
    const answer = await deliver();
    expect(answer.status).toBe(200);
    expect(await serverState()).toEqual(before);
    const { results } = (await answer.json()) as PushResponse;
    const { rows } = await database.client.query<{
      id: string;
      status: string;
    }>("select mutation_id as id, outcome as status from sync_journal");
    const outcomes = new Map(rows.map(({ id, status }) => [id, status]));
    expect(results.length).toBeGreaterThan(0);
    for (const { id, status } of results) {
      expect(status).toBe(outcomes.get(id));
    }
  }

  interface Scenario {
    what: string;
    /** What A does before the push it gives up on. */
    first: () => Promise<unknown>;
    /** What A goes on with, before it sends again. */
    then: () => Promise<unknown>;
    /** What B does meanwhile, without knowing. */
    other: () => Promise<unknown>;
    /** What both show in the end. */
    outcome: (device: Device) => Promise<void>;
    conflicts: number;
  }

  let gratin: string;
  let coffee: string;
  beforeEach(async () => {
    gratin = await a.store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: ["Crème", "Sel"].map((label) => ({
        label,
        defaultStoreId: null,
      })),
    });
    await a.store.meals.addDishes(THURSDAY, [gratin]);
    coffee = await a.store.shopping.addItem({ label: "Café", storeId: null });
    await converge();
    a.time = at("10:00");
    b.time = at("11:00");
  });

  const SCENARIOS: Scenario[] = [
    {
      what: "ticks, one taken back since",
      first: async () => {
        await setChecked(a, "Crème", true);
        await setChecked(a, "Café", true);
      },
      then: async () => {
        a.time = at("10:30");
        await setChecked(a, "Crème", false);
      },
      other: () => setChecked(b, "Sel", true),
      outcome: async (device) => {
        expect(await lineOf(device, "Crème")).toMatchObject({ checked: false });
        expect(await lineOf(device, "Café")).toMatchObject({ checked: true });
        expect(await lineOf(device, "Sel")).toMatchObject({ checked: true });
      },
      conflicts: 0,
    },
    {
      what: "a tick the other takes back later",
      first: () => setChecked(a, "Café", true),
      then: () => a.store.shopping.addItem({ label: "Thé", storeId: null }),
      other: async () => {
        await setChecked(b, "Café", true);
        b.time = at("11:30");
        await setChecked(b, "Café", false);
      },
      outcome: async (device) => {
        expect(await lineOf(device, "Café")).toMatchObject({ checked: false });
        const { lines } = selectShoppingList(
          await readSnapshot(device.db),
          WEEK,
        );
        expect(lines.map(({ label }) => label).sort()).toEqual([
          "Café",
          "Crème",
          "Sel",
          "Thé",
        ]);
      },
      conflicts: 0,
    },
    {
      what: "a meal moved, then an article ticked there",
      first: () => a.store.meals.move(THURSDAY, FRIDAY),
      then: () => setChecked(a, "Crème", true),
      other: () => setChecked(b, "Sel", true),
      outcome: async (device) => {
        for (const label of ["Crème", "Sel"]) {
          const line = await lineOf(device, label);
          expect(line).toMatchObject({ checked: true });
          expect(line.sources).toMatchObject([FRIDAY]);
        }
      },
      conflicts: 0,
    },
    {
      what: "a meal moved, then moved back",
      first: () => a.store.meals.move(THURSDAY, FRIDAY),
      then: () => a.store.meals.move(FRIDAY, THURSDAY),
      other: () => setChecked(b, "Sel", true),
      outcome: async (device) => {
        const line = await lineOf(device, "Sel");
        expect(line).toMatchObject({ checked: true });
        expect(line.sources).toMatchObject([THURSDAY]);
      },
      conflicts: 0,
    },
    {
      what: "a dish renamed twice, and once by the other",
      first: () => a.store.dishes.change(gratin, { name: "Gratin de A" }),
      then: () =>
        a.store.dishes.change(gratin, { name: "Gratin de A, corrigé" }),
      other: () => b.store.dishes.change(gratin, { name: "Gratin de B" }),
      outcome: async (device) => {
        expect(await namesOf(device)).toEqual([
          "Gratin de A, corrigé",
          "Gratin de B",
        ]);
      },
      conflicts: 1,
    },
    {
      what: "an article deleted, that the other renames",
      first: () => a.store.shopping.removeItem(coffee),
      then: () => a.store.shopping.addItem({ label: "Thé", storeId: null }),
      other: () => b.store.shopping.updateItem(coffee, { label: "Café moulu" }),
      outcome: async (device) => {
        expect(await lineOf(device, "Café moulu")).toBeDefined();
        expect(await lineOf(device, "Thé")).toBeDefined();
      },
      conflicts: 1,
    },
  ];

  describe.each(SCENARIOS)(
    "$what",
    ({ first, then, other, outcome, conflicts }) => {
      it.each([
        { arrives: "before A gives up", otherIs: "before A sends again" },
        { arrives: "before A gives up", otherIs: "after A sent again" },
        { arrives: "once sent again", otherIs: "before A sends again" },
        { arrives: "once sent again", otherIs: "after A sent again" },
        { arrives: "long after", otherIs: "before A sends again" },
        { arrives: "long after", otherIs: "after A sent again" },
      ])(
        "the push arrives $arrives, and B syncs $otherIs",
        async ({ arrives, otherIs }) => {
          await first();
          const deliver = await a.syncAndGiveUp();
          const pending = await countPendingMutations(a.db);
          expect(pending).toBeGreaterThan(0);
          if (arrives === "before A gives up") {
            expect((await deliver()).status).toBe(200);
            await arrivesForNothing(deliver);
          }
          await then();
          await other();
          if (otherIs === "before A sends again") await b.sync();
          await a.sync();
          if (arrives === "once sent again") await arrivesForNothing(deliver);
          if (otherIs === "after A sent again") await b.sync();
          await converge();
          if (arrives === "long after") await arrivesForNothing(deliver);
          await converge();

          for (const device of [a, b]) {
            await outcome(device);
            expect(await countConflicts(device.db)).toBe(conflicts);
            expect(device.refused).toBe(0);
          }
          expect(await journalOutcomes()).not.toHaveProperty("rejected");
        },
      );
    },
  );

  it("sent again in smaller pushes, the first one arriving between two of them", async () => {
    for (const label of ["Thé", "Riz", "Miel", "Ail"]) {
      await a.store.shopping.addItem({ label, storeId: null });
    }
    await a.store.dishes.change(gratin, { name: "Gratin de A" });
    await a.store.dishes.change(gratin, { name: "Gratin de A, corrigé" });
    // Too long for the host, twice: the next pushes are smaller.
    const tooLong = () => new Response(null, { status: 504 });
    const deliver = await a.syncAndGiveUp(tooLong());
    await b.store.dishes.change(gratin, { name: "Gratin de B" });
    await b.sync();
    await a.syncAndGiveUp(tooLong());
    // One of them goes through, then the network goes.
    a.pushesBeforeFailure = 1;
    await a.engine.sync();
    a.pushesBeforeFailure = null;
    const left = await countPendingMutations(a.db);
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(6);
    // It holds more than what was processed since: the rest, in its order.
    expect((await deliver()).status).toBe(200);

    await converge();
    await arrivesForNothing(deliver);
    for (const device of [a, b]) {
      expect(await namesOf(device)).toEqual([
        "Gratin de A, corrigé",
        "Gratin de B",
      ]);
      expect(await countConflicts(device.db)).toBe(1);
      for (const label of ["Thé", "Riz", "Miel", "Ail"]) {
        expect(await lineOf(device, label)).toBeDefined();
      }
      expect(device.refused).toBe(0);
    }
    expect(await journalOutcomes()).not.toHaveProperty("rejected");
  });
});

/**
 * Two devices and the server, end to end: the local database and the store
 * the screens use, the sync engine, the two routes, and a real Postgres.
 * Only the network is replaced: requests go straight to the route handlers.
 */
import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { migrate } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import { countConflicts, listConflicts } from "@/lib/local-db/conflicts";
import type { LocalDb } from "@/lib/local-db/db";
import { addInitialCategories } from "@/lib/local-db/init";
import { countPendingMutations } from "@/lib/local-db/mutations";
import { readSnapshot, selectShoppingList } from "@/lib/local-db/queries";
import { createLocalStore, type LocalStore } from "@/lib/local-db/store";
import { createTestDb, readDataset } from "@/lib/local-db/testing";
import { newId } from "@/lib/model/ids";
import { newRowDefaults, type Dataset } from "@/lib/model/schema";
import { TABLE_NAMES } from "@/lib/model/tables";
import type { Session } from "@/server/auth/session";
import { createSyncRoutes } from "@/server/sync/http";

import { createSyncEngine, type SyncEngine } from "./engine";
import { SYNC_PATHS } from "./protocol";

// Authentication does not exist yet (#10): the guard knows one identity.
// The two members of the household are told apart here by replacing it.
const guard = vi.hoisted(() => ({ session: null as Session | null }));
vi.mock("@/server/auth/session", async (original) => ({
  ...(await original<typeof import("@/server/auth/session")>()),
  requireSession: () => Promise.resolve(guard.session),
}));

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

  constructor(readonly session: Session) {
    const routes = createSyncRoutes(async () => ({
      client: database.client,
      release: () => {},
    }));
    this.engine = createSyncEngine({
      db: this.db,
      fetch: (input, init) => {
        guard.session = session;
        const path = String(input);
        return routes[path === SYNC_PATHS.push ? "push" : "pull"](
          new Request(`http://localhost:3000${path}`, init),
        );
      },
    });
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

// A database of its own for each test: a device receives everything the
// server has.
beforeEach(async () => {
  database = await openTestDatabase();
  await migrate(database.client);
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
      sources: [{ kind: "manual" as const, itemId: milk, checked }],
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

  it("drop a change the server refuses, and take its state instead", async () => {
    // A row this device has and the server has never heard of.
    const ghost = newId();
    await a.db.dishes.add({ ...newRowDefaults(), id: ghost, name: "Fantôme" });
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

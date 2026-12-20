import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDemoData } from "@/lib/model/demo-data";
import { ROW_SCHEMAS } from "@/lib/model/schema";
import { buildShoppingList } from "@/lib/model/shopping-list";
import {
  TABLES,
  TABLE_NAMES,
  allColumns,
  dexieStores,
  type ColumnDef,
} from "@/lib/model/tables";

import { META_STORE, MUTATIONS_STORE, type LocalDb } from "./db";
import { seedLocalDb } from "./seed";
import { createTestDb } from "./testing";

const START = "2026-12-21";
let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

describe("local database schema", () => {
  it("has one store per catalogue table, keyed by id, the queue and the sync memory", async () => {
    await db.open();
    expect(db.tables.map((table) => table.name).sort()).toEqual(
      [...TABLE_NAMES, MUTATIONS_STORE, META_STORE].sort(),
    );
    for (const table of TABLE_NAMES) {
      expect(db.table(table).schema.primKey.name, table).toBe("id");
    }
  });

  it("indexes exactly the columns flagged in the catalogue, and the conflict mention", async () => {
    await db.open();
    for (const table of TABLE_NAMES) {
      const columns: Record<string, ColumnDef> = TABLES[table].columns;
      const expected = [
        ...Object.keys(columns).filter((name) => columns[name].indexed),
        "conflictKind",
      ];
      const actual = db.table(table).schema.indexes.map((index) => index.name);
      expect(actual.sort(), table).toEqual(expected.sort());
      // An index on an unknown column would be silently useless.
      for (const name of actual)
        expect(Object.keys(allColumns(table))).toContain(name);
    }
  });

  it("keeps the queue in insertion order, with unique mutation identifiers", async () => {
    await db.open();
    const { primKey, indexes } = db.mutations.schema;
    expect(primKey).toMatchObject({ name: "seq", auto: true });
    expect(indexes.find((index) => index.name === "id")?.unique).toBe(true);
  });

  it("upgrades a version 1 database without losing its rows", async () => {
    const name = db.name;
    const data = buildDemoData(START);
    const v1 = new Dexie(name);
    v1.version(1).stores(dexieStores());
    await v1.table("dishes").bulkAdd(data.dishes);
    v1.close();

    expect(await db.dishes.count()).toBe(data.dishes.length);
    expect(await db.mutations.count()).toBe(0);
  });

  it("upgrades a version 2 database: rows, queue and what its mutations knew", async () => {
    const name = db.name;
    const data = buildDemoData(START);
    const v2 = new Dexie(name);
    v2.version(1).stores(dexieStores());
    v2.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    await v2.table("dishes").bulkAdd(data.dishes);
    await v2.table(MUTATIONS_STORE).add({
      id: "00000000-0000-4000-8000-000000000001",
      batchId: "00000000-0000-4000-8000-000000000002",
      table: "dishes",
      rowId: data.dishes[0]!.id,
      type: "update",
      fields: { name: "Renommé" },
      baseVersion: 12,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    v2.close();

    expect(await db.dishes.count()).toBe(data.dishes.length);
    // A mutation queued before the sync engine existed is kept, and is not
    // taken for better informed than it was.
    expect(await db.mutations.toArray()).toMatchObject([
      { fields: { name: "Renommé" }, baseVersion: 12, knownVersion: 12 },
    ]);
    expect(await db.meta.count()).toBe(0);
  });
});

describe("local database content", () => {
  it("stores the demo data and reads it back valid and unchanged", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    for (const table of TABLE_NAMES) {
      const rows = await db.table(table).toArray();
      expect(rows, table).toHaveLength(data[table].length);
      for (const row of rows)
        expect(ROW_SCHEMAS[table].parse(row)).toEqual(row);
    }
  });

  it("seeding twice does not duplicate rows", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    await seedLocalDb(db, data);
    expect(await db.dishes.count()).toBe(10);
    expect(await db.mealDishes.count()).toBe(data.mealDishes.length);
  });

  it("queries the week by date and builds the shopping list from local rows", async () => {
    await seedLocalDb(db, buildDemoData(START));
    const week = await db.mealDishes
      .where("date")
      .between(START, "2026-12-27", true, true)
      .toArray();
    expect(week).toHaveLength(10);

    const lines = buildShoppingList(
      {
        dishes: await db.dishes.toArray(),
        dishIngredients: await db.dishIngredients.toArray(),
        mealDishes: week,
        shoppingItems: await db.shoppingItems.toArray(),
      },
      START,
    );
    expect(lines.find((line) => line.label === "Œufs")?.sources).toHaveLength(
      4,
    );
  });

  it("finds the ingredients of a dish through the dishId index", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    const gratin = data.dishes.find(
      (dish) => dish.name === "Gratin dauphinois",
    )!;
    const ingredients = await db.dishIngredients
      .where("dishId")
      .equals(gratin.id)
      .sortBy("position");
    expect(ingredients.map((ingredient) => ingredient.label)).toEqual([
      "Pommes de terre",
      "Crème fraîche",
      "Lait",
      "Ail",
    ]);
  });
});

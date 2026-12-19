import "fake-indexeddb/auto";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDemoData } from "@/lib/model/demo-data";
import { ROW_SCHEMAS } from "@/lib/model/schema";
import { buildShoppingList } from "@/lib/model/shopping-list";
import {
  TABLES,
  TABLE_NAMES,
  allColumns,
  type ColumnDef,
} from "@/lib/model/tables";

import { createLocalDb, type LocalDb } from "./db";
import { seedLocalDb } from "./seed";

const START = "2026-12-21";
let db: LocalDb;
let counter = 0;

beforeEach(() => {
  db = createLocalDb(`courses-test-${++counter}`);
});

afterEach(async () => {
  await db.delete();
});

describe("local database schema", () => {
  it("has one store per catalogue table, keyed by id", async () => {
    await db.open();
    expect(db.tables.map((table) => table.name).sort()).toEqual(
      [...TABLE_NAMES].sort(),
    );
    for (const table of TABLE_NAMES) {
      expect(db.table(table).schema.primKey.name, table).toBe("id");
    }
  });

  it("indexes exactly the columns flagged in the catalogue", async () => {
    await db.open();
    for (const table of TABLE_NAMES) {
      const columns: Record<string, ColumnDef> = TABLES[table].columns;
      const expected = Object.keys(columns).filter(
        (name) => columns[name].indexed,
      );
      const actual = db.table(table).schema.indexes.map((index) => index.name);
      expect(actual.sort(), table).toEqual(expected.sort());
      // An index on an unknown column would be silently useless.
      for (const name of actual)
        expect(Object.keys(allColumns(table))).toContain(name);
    }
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

/** The merge of two dishes and its « Annuler » (ticket #275). */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { LocalDb } from "./db";
import { listPendingMutations } from "./mutations";
import {
  readSnapshot,
  selectDish,
  selectDishes,
  selectMeals,
  selectShoppingList,
} from "./queries";
import { createLocalStore, type LocalStore, type MealRef } from "./store";
import { createTestDb } from "./testing";

const TODAY = "2026-12-21";
const PAST: MealRef = { date: "2026-12-10", slot: "dinner" };
const MONDAY: MealRef = { date: TODAY, slot: "dinner" };
const NOW = "2026-12-20T08:00:00.000Z";

let db: LocalDb;
let store: LocalStore;
let old: string;
let kept: string;

beforeEach(async () => {
  db = createTestDb();
  store = createLocalStore(db, { now: () => new Date(NOW) });
  const category = await store.categories.create({ label: "Au four" });
  const market = await store.stores.create({ label: "Marché" });
  old = await store.dishes.save({
    name: "Gratin dauphinois",
    recipeUrl: "https://example.test/gratin",
    categoryIds: [category],
    ingredients: [
      { label: "Crème", defaultStoreId: market },
      { label: "Muscade", defaultStoreId: null },
    ],
  });
  kept = await store.dishes.save({
    name: "Gratin",
    categoryIds: [],
    ingredients: [{ label: "crème", defaultStoreId: null }],
  });
  await store.meals.addDishes(PAST, [old]);
  await store.meals.addDishes(MONDAY, [old, kept]);
});

afterEach(async () => {
  await db.delete();
});

const view = async (id: string) => selectDish(await readSnapshot(db), id)!;
const count = async () => (await listPendingMutations(db)).length;
/** All that the screens show, without what only the sync reads. */
async function everything() {
  const snapshot = await readSnapshot(db);
  return JSON.parse(
    JSON.stringify({
      dishes: selectDishes(snapshot),
      past: selectMeals(snapshot, PAST.date, 1),
      planned: selectMeals(snapshot, TODAY, 7),
      list: selectShoppingList(snapshot, TODAY),
    }),
    (key, value: unknown) =>
      key === "seen" || key === "updatedAt" ? undefined : value,
  ) as unknown;
}

describe("merging two dishes", () => {
  it("leaves the dish kept as it was, and takes the other one off", async () => {
    const before = await db.dishes.get(kept);
    const written = await count();

    expect(await store.dishes.merge(old, kept)).toEqual({
      dishId: old,
      keptId: kept,
    });

    expect(await db.dishes.get(kept)).toEqual(before);
    expect((await view(kept)).ingredients.map(({ label }) => label)).toEqual([
      "crème",
    ]);
    expect(await view(old)).toBeNull();
    expect((await count()) - written).toBe(2);
  });

  it("is undone completely, an article already taken included", async () => {
    const creme = selectShoppingList(await readSnapshot(db), TODAY).lines.find(
      (line) => line.label.toLowerCase() === "crème",
    )!;
    await store.shopping.setChecked(creme, true);
    const before = await everything();

    const merge = await store.dishes.merge(old, kept);
    expect(await everything()).not.toEqual(before);
    await store.dishes.undoMerge(merge!);

    expect(await everything()).toEqual(before);
    expect((await db.dishes.get(old))!.mergedInto).toBeNull();
  });

  it("does nothing with a dish deleted meanwhile, nor with itself", async () => {
    const written = await count();
    expect(await store.dishes.merge(old, old)).toBeNull();
    expect(await count()).toBe(written);

    await store.dishes.remove(kept, { today: TODAY });
    const deleted = await count();
    expect(await store.dishes.merge(old, kept)).toBeNull();
    expect(await store.dishes.merge(kept, old)).toBeNull();
    expect(await count()).toBe(deleted);
  });

  it("does nothing with a dish that waits to be sorted", async () => {
    await db.dishes.update(kept, {
      conflictKind: "delete",
      conflictAt: NOW,
    });
    expect(await store.dishes.merge(old, kept)).toBeNull();
    expect(await store.dishes.merge(kept, old)).toBeNull();
    expect(await view(old)).not.toBeNull();
  });

  it("does not undo a merge made since into another dish", async () => {
    const third = await store.dishes.save({
      name: "Gratin savoyard",
      categoryIds: [],
      ingredients: [],
    });
    const first = await store.dishes.merge(old, kept);
    await store.dishes.undoMerge(first!);
    await store.dishes.merge(old, third);
    await store.dishes.undoMerge(first!);
    expect(await db.dishes.get(old)).toMatchObject({ mergedInto: third });
    expect(await view(old)).toBeNull();
  });
});

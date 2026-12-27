/**
 * What a device shows and writes once a dish was merged into another (ticket
 * #275): its meals are those of the dish kept, without a row rewritten.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  mealDishId,
  plannedShoppingItemId,
  type MealSlot,
} from "@/lib/model/ids";

import { countConflicts } from "./conflicts";
import type { LocalDb } from "./db";
import { selectHistory } from "./history";
import { listPendingMutations } from "./mutations";
import {
  readSnapshot,
  selectDish,
  selectDishes,
  selectLastMealDates,
  selectMeals,
  selectMealUses,
  selectShoppingList,
  selectUpcomingMeals,
} from "./queries";
import { resolveConflict } from "./resolve";
import { createLocalStore, type LocalStore, type MealRef } from "./store";
import { createTestDb, mergeDish } from "./testing";

const TODAY = "2026-12-21";
const PAST: MealRef = { date: "2026-12-10", slot: "dinner" };
const MONDAY: MealRef = { date: TODAY, slot: "dinner" };
const FRIDAY: MealRef = { date: "2026-12-25", slot: "lunch" };

let db: LocalDb;
let store: LocalStore;
let clock: string;
/** The dish merged, and the one kept. */
let old: string;
let kept: string;

const at = (time: string) => `2026-12-20T${time}:00.000Z`;

const newDish = (name: string, ...labels: string[]) =>
  store.dishes.save({
    name,
    categoryIds: [],
    ingredients: labels.map((label) => ({ label, defaultStoreId: null })),
  });

beforeEach(async () => {
  db = createTestDb();
  clock = at("08:00");
  store = createLocalStore(db, { now: () => new Date(clock) });
  old = await newDish("Gratin dauphinois", "Crème", "Muscade");
  kept = await newDish("Gratin", "crème", "Pommes de terre");
});

afterEach(async () => {
  await db.delete();
});

const merge = (dishId = old, keptId = kept) =>
  mergeDish(db, dishId, keptId, { now: () => new Date(clock) });

/** The names of the dishes a meal shows. */
async function shown({ date, slot }: MealRef): Promise<string[]> {
  const [day] = selectMeals(await readSnapshot(db), date, 1);
  return day[slot].map((entry) => entry.dish.name);
}

const list = async () =>
  selectShoppingList(await readSnapshot(db), TODAY).lines;
const lineOf = async (label: string) =>
  (await list()).find(
    (line) => line.label.toLowerCase() === label.toLowerCase(),
  )!;
const labels = async () => (await list()).map((line) => line.label).sort();
const count = async () => (await listPendingMutations(db)).length;
const liveRows = async () =>
  (await db.mealDishes.toArray()).filter((row) => row.deletedAt === null)
    .length;

describe("the meals of a merged dish", () => {
  beforeEach(async () => {
    for (const meal of [PAST, MONDAY, FRIDAY]) {
      await store.meals.addDishes(meal, [old]);
    }
    await store.meals.addDishes(FRIDAY, [kept]);
  });

  it("show the dish kept, past and to come, once in a meal that had both", async () => {
    const before = await count();
    await merge();
    // Two mutations, however many meals there are.
    expect((await count()) - before).toBe(2);

    for (const meal of [PAST, MONDAY, FRIDAY]) {
      expect(await shown(meal)).toEqual(["Gratin"]);
    }
    const { weeks } = selectHistory(await readSnapshot(db), TODAY, 4);
    expect(weeks.map((week) => week.days[0].dinner[0].dish.id)).toEqual([kept]);
  });

  it("count for the dish kept, which is the only one left anywhere", async () => {
    await merge();
    const snapshot = await readSnapshot(db);
    expect(selectDishes(snapshot).map((dish) => dish.name)).toEqual(["Gratin"]);
    expect(selectDish(snapshot, old)).toBeNull();
    expect([...selectMealUses(snapshot, TODAY)]).toEqual([
      [kept, { count: 3, lastDate: PAST.date, nextDate: TODAY }],
    ]);
    expect([...selectLastMealDates(snapshot, TODAY)]).toEqual([
      [kept, PAST.date],
    ]);
    expect(selectUpcomingMeals(snapshot, kept, TODAY)).toEqual([
      MONDAY,
      FRIDAY,
    ]);
    expect(selectUpcomingMeals(snapshot, old, TODAY)).toEqual([]);
  });

  it("follow a chain: merged into one that is merged in its turn", async () => {
    const last = await newDish("Gratin de famille");
    await merge();
    await merge(kept, last);
    for (const meal of [PAST, MONDAY, FRIDAY]) {
      expect(await shown(meal)).toEqual(["Gratin de famille"]);
    }
  });

  it("show their own dish, deleted, once each was merged into the other", async () => {
    await merge();
    // As the other phone did, offline: its mutations change the other row.
    await db.dishes.update(kept, {
      mergedInto: old,
      deletedAt: at("08:00"),
    });
    expect(await shown(PAST)).toEqual(["Gratin dauphinois"]);
    expect((await shown(FRIDAY)).sort()).toEqual([
      "Gratin",
      "Gratin dauphinois",
    ]);
    expect(await labels()).toEqual([]);
    expect(selectDishes(await readSnapshot(db))).toEqual([]);
  });

  it("leave the menu with the dish kept, and come back with « Annuler »", async () => {
    await merge();
    const { changes, count: deleted } = await store.dishes.removeMany([kept], {
      today: TODAY,
    });
    expect(deleted).toBe(1);
    expect(await shown(MONDAY)).toEqual([]);
    expect(await shown(FRIDAY)).toEqual([]);
    // A past meal keeps the name of the dish kept, as for any deletion.
    expect(await shown(PAST)).toEqual(["Gratin"]);

    await store.dishes.undo(changes);
    for (const meal of [PAST, MONDAY, FRIDAY]) {
      expect(await shown(meal)).toEqual(["Gratin"]);
    }
  });

  it("show the dish kept, deleted by the other phone, and buy nothing for it", async () => {
    await merge();
    await db.dishes.update(kept, { deletedAt: at("09:00") });
    expect(await shown(PAST)).toEqual(["Gratin"]);
    expect(await shown(MONDAY)).toEqual(["Gratin"]);
    expect(await labels()).toEqual([]);
  });

  it("lose it with every row that would show it, and get it back once", async () => {
    await merge();
    await store.meals.removeDish(FRIDAY, kept);
    expect(await shown(FRIDAY)).toEqual([]);
    await store.meals.addDishes(FRIDAY, [kept]);
    expect(await shown(FRIDAY)).toEqual(["Gratin"]);
  });

  it("do not get the dish kept twice", async () => {
    await merge();
    const before = await count();
    await store.meals.addDishes(MONDAY, [kept]);
    expect(await count()).toBe(before);
  });

  it("move as they are, and come back", async () => {
    await merge();
    const to: MealRef = { date: "2026-12-23", slot: "dinner" };
    const move = await store.meals.move(MONDAY, to);
    expect(await shown(MONDAY)).toEqual([]);
    expect(await shown(to)).toEqual(["Gratin"]);
    await store.meals.undoMove(move!);
    expect(await shown(MONDAY)).toEqual(["Gratin"]);
    expect(await shown(to)).toEqual([]);
  });

  it("keep the dish kept in both when two meals that show it are swapped", async () => {
    await merge();
    const before = await count();
    await store.meals.move(MONDAY, FRIDAY);
    expect(await count()).toBe(before);
    expect(await shown(MONDAY)).toEqual(["Gratin"]);
    expect(await shown(FRIDAY)).toEqual(["Gratin"]);
  });

  it("are not touched, so that the dish brought back has them all again", async () => {
    const rows = await liveRows();
    await merge();
    expect(await liveRows()).toBe(rows);
    await db.dishes.update(old, { mergedInto: null, deletedAt: null });
    expect(await shown(PAST)).toEqual(["Gratin dauphinois"]);
    expect((await shown(FRIDAY)).sort()).toEqual([
      "Gratin",
      "Gratin dauphinois",
    ]);
  });
});

describe("the shopping list of a merged dish", () => {
  beforeEach(async () => {
    await store.meals.addDishes(MONDAY, [old]);
  });

  it("asks for the articles of the dish kept, and no other", async () => {
    await merge();
    expect(await labels()).toEqual(["crème", "Pommes de terre"].sort());
  });

  it("keeps what was done on an article both dishes have", async () => {
    const market = await store.stores.create({ label: "Marché" });
    await store.shopping.moveToStore(await lineOf("Crème"), market);
    clock = at("08:10");
    await store.shopping.setChecked(await lineOf("Crème"), true);
    await merge();
    expect(await lineOf("crème")).toMatchObject({
      checked: true,
      storeId: market,
    });
    expect(await lineOf("Pommes de terre")).toMatchObject({ checked: false });
  });

  it("unchecks, and checks again, an article taken before the merge", async () => {
    const market = await store.stores.create({ label: "Marché" });
    await store.shopping.moveToStore(await lineOf("Crème"), market);
    await store.shopping.setChecked(await lineOf("Crème"), true);
    await merge();

    clock = at("09:00");
    await store.shopping.setChecked(await lineOf("crème"), false);
    expect(await lineOf("crème")).toMatchObject({
      checked: false,
      storeId: market,
    });
    clock = at("09:10");
    await store.shopping.setChecked(await lineOf("crème"), true);
    expect(await lineOf("crème")).toMatchObject({ checked: true });
  });

  it("follows « pas urgent » and the removal made before the merge", async () => {
    await store.shopping.setNotUrgent(await lineOf("Crème"), true);
    await merge();
    expect((await lineOf("crème")).notUrgent).toBe(true);
    clock = at("09:00");
    await store.shopping.setNotUrgent(await lineOf("crème"), false);
    expect((await lineOf("crème")).notUrgent).toBe(false);

    clock = at("09:10");
    const removed = await store.shopping.removeLine(await lineOf("crème"));
    expect(await labels()).toEqual(["Pommes de terre"]);
    clock = at("09:20");
    await store.shopping.restoreLine(removed);
    expect(await labels()).toEqual(["crème", "Pommes de terre"].sort());
  });

  it("clears an article taken before the merge", async () => {
    await store.shopping.setChecked(await lineOf("Crème"), true);
    await merge();
    clock = at("09:00");
    const { count: cleared } = await store.shopping.clearTaken([
      await lineOf("crème"),
    ]);
    expect(cleared).toBe(1);
    expect(await labels()).toEqual(["Pommes de terre"]);
  });

  it("counts a purchase made for the merged dish by a phone that did not know", async () => {
    const row = mealDishId(MONDAY.date, MONDAY.slot as MealSlot, old);
    const cream = (await lineOf("Crème")).sources[0];
    await merge();
    // The gesture of the other phone, received after the merge.
    clock = at("10:00");
    await store.shopping.setChecked({ sources: [cream] }, true);
    expect(await lineOf("crème")).toMatchObject({ checked: true });
    expect(
      (await db.shoppingItems.toArray()).map((state) => state.mealDishId),
    ).toEqual([row]);
  });

  it("keeps the state of the dish kept where it was planned already", async () => {
    await store.shopping.setChecked(await lineOf("Muscade"), true);
    await store.shopping.removeLine(await lineOf("Crème"));
    await store.meals.addDishes(MONDAY, [kept]);
    await merge();
    // Taken out of the list for the other dish only.
    expect(await lineOf("crème")).toMatchObject({ checked: false });
  });

  it("keeps a dish without ingredient taken, under the name kept", async () => {
    const pizza = await newDish("Pizza");
    const frozen = await newDish("Pizza surgelée");
    await store.meals.addDishes(FRIDAY, [pizza]);
    await store.shopping.setChecked(await lineOf("Pizza"), true);
    await merge(pizza, frozen);
    expect(await lineOf("Pizza surgelée")).toMatchObject({ checked: true });
    expect(await labels()).not.toContain("Pizza");
  });

  it("gives back to the dish brought back what was done meanwhile", async () => {
    await merge();
    clock = at("09:00");
    await store.shopping.setChecked(await lineOf("crème"), true);
    await db.dishes.update(old, { mergedInto: null, deletedAt: null });
    expect(await lineOf("Crème")).toMatchObject({ checked: true });
    expect(await lineOf("Muscade")).toMatchObject({ checked: false });
  });

  it("writes on the article of the dish kept", async () => {
    await merge();
    const [line] = [await lineOf("Pommes de terre")];
    await store.shopping.setChecked(line, true);
    const [source] = line.sources;
    if (source.kind !== "planned") throw new Error("not planned");
    expect(source).toMatchObject({ dishId: kept, dishName: "Gratin" });
    expect(source.itemId).toBe(
      plannedShoppingItemId(
        mealDishId(MONDAY.date, MONDAY.slot, old),
        source.dishIngredientId,
      ),
    );
  });
});

describe("a dish taken out of a meal before the merge", () => {
  it("does not come back with its purchases when the dish kept is added", async () => {
    await store.meals.addDishes(MONDAY, [old]);
    await store.shopping.setChecked(await lineOf("Crème"), true);
    await store.meals.removeDish(MONDAY, old);
    clock = at("09:00");
    await merge();
    clock = at("10:00");
    await store.meals.addDishes(MONDAY, [kept]);
    expect(await shown(MONDAY)).toEqual(["Gratin"]);
    expect(await lineOf("crème")).toMatchObject({ checked: false });
  });

  it("comes back with them when it was taken out since", async () => {
    await store.meals.addDishes(MONDAY, [old]);
    await store.shopping.setChecked(await lineOf("Crème"), true);
    await merge();
    clock = at("09:00");
    await store.meals.removeDish(MONDAY, kept);
    await store.meals.addDishes(MONDAY, [kept]);
    expect(await lineOf("crème")).toMatchObject({ checked: true });
  });
});

describe("a merge that met a change of the other phone", () => {
  beforeEach(async () => {
    await store.meals.addDishes(PAST, [old]);
    await store.meals.addDishes(MONDAY, [old]);
    await merge();
    // As the server gives it back: live, to be sorted.
    await db.dishes.update(old, {
      deletedAt: null,
      name: "Gratin savoyard",
      conflictKind: "delete",
      conflictBy: "a11ce000-0000-4000-8000-000000000001",
      conflictAt: at("08:00"),
    });
  });

  it("gives the dish its meals back until it is sorted", async () => {
    expect(await shown(MONDAY)).toEqual(["Gratin savoyard"]);
    expect(await countConflicts(db)).toBe(1);
  });

  it("is made again by « Supprimer »: its meals stay, with the dish kept", async () => {
    await resolveConflict(db, { table: "dishes", rowId: old }, "remove", {
      today: TODAY,
    });
    expect(await shown(PAST)).toEqual(["Gratin"]);
    expect(await shown(MONDAY)).toEqual(["Gratin"]);
    expect(await countConflicts(db)).toBe(0);
  });

  it("is forgotten by « Garder », even if the dish is deleted later", async () => {
    await resolveConflict(db, { table: "dishes", rowId: old }, "keep", {
      today: TODAY,
    });
    expect((await db.dishes.get(old))!.mergedInto).toBeNull();
    await store.dishes.remove(old, { today: TODAY });
    expect(await shown(PAST)).toEqual(["Gratin savoyard"]);
    expect(await shown(MONDAY)).toEqual([]);
  });

  it("is forgotten when the dish is deleted from its own screen", async () => {
    await store.dishes.remove(old, { today: TODAY });
    expect(await shown(PAST)).toEqual(["Gratin savoyard"]);
    expect(await shown(MONDAY)).toEqual([]);
  });
});

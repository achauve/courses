import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { addDays } from "@/lib/model/dates";
import { buildDemoData } from "@/lib/model/demo-data";
import { conflictCopyId, mealRemarkId, newId } from "@/lib/model/ids";
import {
  INITIAL_CATEGORIES,
  RETIRED_INITIAL_CATEGORIES,
} from "@/lib/model/initial-data";
import { newRowDefaults } from "@/lib/model/schema";
import type { Dataset, Dish } from "@/lib/model/schema";

import type { LocalDb } from "./db";
import {
  countPlannedMeals,
  filterDishes,
  readSnapshot,
  selectCategories,
  selectDish,
  selectDishes,
  selectLastMealDates,
  selectMealUses,
  selectMeals,
  selectNoteUses,
  selectPlanLength,
  selectRememberedItems,
  selectShoppingList,
  selectStores,
  selectStoreUses,
  selectUpcomingMeals,
  type MealItem,
} from "./queries";
import { seedLocalDb } from "./seed";
import { createLocalStore, type LocalStore } from "./store";
import { createTestDb } from "./testing";

const START = "2026-12-21";
let db: LocalDb;
let store: LocalStore;
let data: Dataset;

beforeEach(async () => {
  db = createTestDb();
  store = createLocalStore(db);
  data = buildDemoData(START);
  await seedLocalDb(db, data);
});

afterEach(async () => {
  await db.delete();
});

const dishNamed = (name: string) =>
  data.dishes.find((dish) => dish.name === name)!;
const storeNamed = (label: string) =>
  data.stores.find((row) => row.label === label)!;
const categoryNamed = (label: string) =>
  data.categories.find((row) => row.label === label)!;
const names = (dishes: { name: string }[]) => dishes.map((dish) => dish.name);

/** A copy set aside by the server after a conflicting rename. */
function conflictCopyOf(dish: Dish, name: string): Dish {
  return {
    ...dish,
    id: conflictCopyId(newId()),
    name,
    conflictOf: dish.id,
    conflictKind: "edit",
    conflictBy: newId(),
    conflictAt: "2026-12-18T18:42:00.000Z",
  };
}

describe("dishes", () => {
  it("lists the dishes by name, with their categories and ingredients", async () => {
    const dishes = selectDishes(await readSnapshot(db));

    expect(dishes).toHaveLength(11);
    expect(names(dishes)).toEqual(
      [...names(dishes)].sort((a, b) => a.localeCompare(b, "fr")),
    );
    const salad = dishes.find((dish) => dish.name === "Salade niçoise")!;
    expect(salad.categories.map((category) => category.label)).toEqual([
      "Rapide",
      "Froid",
    ]);
    expect(salad.ingredients.map((line) => line.label)).toEqual([
      "Tomates",
      "Œufs",
      "Thon",
      "Olives noires",
      "Haricots verts",
    ]);
    expect(salad.ingredients[0].defaultStore?.label).toBe("Supermarché");
    expect(salad.pending).toBe(false);
  });

  it("searches by name without accents or case, and filters by category", async () => {
    const dishes = selectDishes(await readSnapshot(db));
    const quick = INITIAL_CATEGORIES[0].id;

    expect(names(filterDishes(dishes, { search: "  PATES " }))).toEqual([
      "Pâtes à la carbonara",
    ]);
    expect(names(filterDishes(dishes, { search: "nicoise" }))).toEqual([
      "Salade niçoise",
    ]);
    const quickDishes = filterDishes(dishes, { categoryIds: [quick] });
    expect(quickDishes.length).toBeGreaterThan(1);
    expect(
      quickDishes.every((dish) =>
        dish.categories.some((category) => category.id === quick),
      ),
    ).toBe(true);
    expect(
      names(filterDishes(dishes, { search: "salade", categoryIds: [quick] })),
    ).toEqual(["Salade niçoise"]);
    expect(filterDishes(dishes, { search: "zzz" })).toEqual([]);
    // By course, with the others.
    expect(names(filterDishes(dishes, { course: "starter" }))).toEqual([
      "Soupe de potiron",
      "Taboulé",
    ]);
    expect(
      names(filterDishes(dishes, { course: "starter", categoryIds: [quick] })),
    ).toEqual([]);
    expect(
      names(filterDishes(dishes, { course: "dessert", search: "MOUSSE" })),
    ).toEqual(["Mousse au chocolat"]);
    expect(filterDishes(dishes, { course: "main" })).toHaveLength(8);
    expect(filterDishes(dishes)).toHaveLength(11);
  });

  it("keeps the dishes that have every category checked (ticket #154)", async () => {
    const dishes = selectDishes(await readSnapshot(db));
    const [quick, cold] = INITIAL_CATEGORIES.map((category) => category.id);

    expect(filterDishes(dishes, { categoryIds: [] })).toHaveLength(11);
    expect(names(filterDishes(dishes, { categoryIds: [cold] }))).toEqual([
      "Mousse au chocolat",
      "Salade niçoise",
      "Taboulé",
    ]);
    // Pâtes (quick only) and Taboulé (cold only) are left out.
    expect(names(filterDishes(dishes, { categoryIds: [quick, cold] }))).toEqual(
      ["Salade niçoise"],
    );
    expect(names(filterDishes(dishes, { categoryIds: [cold, quick] }))).toEqual(
      ["Salade niçoise"],
    );
    // With the search and the course: all must match.
    expect(
      filterDishes(dishes, { categoryIds: [quick, cold], search: "taboul" }),
    ).toEqual([]);
    expect(
      names(filterDishes(dishes, { categoryIds: [cold], course: "starter" })),
    ).toEqual(["Taboulé"]);
    expect(
      filterDishes(dishes, { categoryIds: [quick, cold], course: "dessert" }),
    ).toEqual([]);
  });

  it("leaves out what was deleted: dishes, lines, categories, stores", async () => {
    const gratin = dishNamed("Gratin dauphinois");
    const lines = data.dishIngredients.filter(
      (line) => line.dishId === gratin.id,
    );
    await store.dishes.save({
      id: gratin.id,
      name: gratin.name,
      categoryIds: data.categories.map((category) => category.id),
      ingredients: lines.slice(1),
    });
    await store.categories.remove(categoryNamed("Au four").id);
    await store.stores.remove(storeNamed("Supermarché").id);
    await store.dishes.remove(dishNamed("Salade niçoise").id);

    const snapshot = await readSnapshot(db);
    const view = selectDish(snapshot, gratin.id)!;

    expect(names(selectDishes(snapshot))).not.toContain("Salade niçoise");
    expect(selectDish(snapshot, dishNamed("Salade niçoise").id)).toBeNull();
    expect(selectDish(snapshot, newId())).toBeNull();
    expect(view.categories.map((category) => category.label)).toEqual([
      "Rapide",
      "Froid",
      "Mijoté",
    ]);
    expect(
      view.ingredients.map((line) => [line.label, line.defaultStore?.label]),
    ).toEqual([
      ["Crème fraîche", undefined],
      ["Lait", undefined],
      ["Ail", "Marché"],
    ]);
  });

  it("flags a dish while one of its changes waits to be sent", async () => {
    const gratin = dishNamed("Gratin dauphinois");
    const lines = data.dishIngredients.filter(
      (line) => line.dishId === gratin.id,
    );
    // Only a line changes: the dish row itself is untouched.
    await store.dishes.save({
      id: gratin.id,
      name: gratin.name,
      categoryIds: [categoryNamed("Au four").id],
      ingredients: [
        { ...lines[0], label: "Pommes de terre nouvelles" },
        ...lines.slice(1),
      ],
    });

    const dishes = selectDishes(await readSnapshot(db));
    expect(names(dishes.filter((dish) => dish.pending))).toEqual([
      "Gratin dauphinois",
    ]);
  });

  it("puts a conflict copy right after its original", async () => {
    const gratin = dishNamed("Gratin dauphinois");
    await db.dishes.add(conflictCopyOf(gratin, "Tian de pommes de terre"));

    const dishes = selectDishes(await readSnapshot(db));
    const index = dishes.findIndex((dish) => dish.id === gratin.id);

    expect(dishes).toHaveLength(12);
    expect(dishes[index + 1]).toMatchObject({
      name: "Tian de pommes de terre",
      conflictOf: gratin.id,
      ingredients: [],
    });
  });

  it("puts the copy of a copy right after it (ticket #185)", async () => {
    const gratin = dishNamed("Gratin dauphinois");
    const copy = conflictCopyOf(gratin, "Tian de pommes de terre");
    await db.dishes.bulkAdd([copy, conflictCopyOf(copy, "Tian de courge")]);

    const dishes = names(selectDishes(await readSnapshot(db)));

    expect(dishes).toHaveLength(13);
    const index = dishes.indexOf("Gratin dauphinois");
    expect(dishes.slice(index, index + 3)).toEqual([
      "Gratin dauphinois",
      "Tian de pommes de terre",
      "Tian de courge",
    ]);
  });
});

describe("categories and stores", () => {
  it("counts the dishes of each category", async () => {
    await store.dishes.remove(dishNamed("Salade niçoise").id);
    const categories = selectCategories(await readSnapshot(db));

    expect(categories.map((category) => category.label)).toEqual([
      "Rapide",
      "Froid",
      "Au four",
      "Mijoté",
    ]);
    const expected = (label: string) => {
      const id = categoryNamed(label).id;
      return data.dishCategories.filter(
        (link) =>
          link.categoryId === id &&
          link.dishId !== dishNamed("Salade niçoise").id,
      ).length;
    };
    expect(categories.map((category) => category.dishCount)).toEqual(
      ["Rapide", "Froid", "Au four", "Mijoté"].map(expected),
    );
  });

  it("orders the categories as the mockups: the initial ones, then by label", async () => {
    const rapide = INITIAL_CATEGORIES.find((c) => c.key === "rapide")!.id;
    await store.categories.create({ label: "Végé" });
    await store.categories.create({ label: "apéro" });
    await store.categories.rename(rapide, "Vite fait");
    const snapshot = await readSnapshot(db);
    snapshot.categories.push({
      ...snapshot.categories.find((c) => c.id === rapide)!,
      id: conflictCopyId(newId()),
      label: "Express",
      conflictOf: rapide,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: "2026-12-18T18:42:00.000Z",
    });

    expect(selectCategories(snapshot).map((c) => c.label)).toEqual([
      "Vite fait",
      "Express",
      "Froid",
      "apéro",
      "Au four",
      "Mijoté",
      "Végé",
    ]);
    // A dish carries its categories in the same order.
    const salad = selectDishes(snapshot).find(
      (dish) => dish.name === "Salade niçoise",
    )!;
    expect(salad.categories.map((c) => c.label)).toEqual([
      "Vite fait",
      "Froid",
    ]);
  });

  it("keeps Normal and Long, for a household that kept them, between Rapide and Froid", async () => {
    await db.categories.bulkAdd(
      RETIRED_INITIAL_CATEGORIES.map(({ id, label, color, icon }) => ({
        ...newRowDefaults(),
        id,
        label,
        color,
        icon,
      })),
    );

    expect(
      selectCategories(await readSnapshot(db)).map((c) => c.label),
    ).toEqual(["Rapide", "Normal", "Long", "Froid", "Au four", "Mijoté"]);
  });

  it("lists the stores in display order", async () => {
    await store.stores.move(storeNamed("Boulangerie").id, 0);
    const added = await store.stores.create({ label: "Épicerie" });
    await store.stores.remove(storeNamed("Marché").id);

    expect(
      selectStores(await readSnapshot(db)).map((row) => row.label),
    ).toEqual(["Boulangerie", "Supermarché", "Épicerie"]);
    expect(added).toBeDefined();
  });

  it("counts the ingredients of each store, those of a deleted store going without", async () => {
    const live = (row: { deletedAt: string | null }) => row.deletedAt === null;
    const ingredients = data.dishIngredients.filter(live);
    const of = (label: string) =>
      ingredients.filter((row) => row.defaultStoreId === storeNamed(label).id)
        .length;
    const market = of("Marché");
    const without = ingredients.filter(
      (row) => row.defaultStoreId === null,
    ).length;
    const salad = dishNamed("Salade niçoise");
    const saladLines = ingredients.filter((row) => row.dishId === salad.id);

    await store.stores.remove(storeNamed("Marché").id);
    await store.dishes.remove(salad.id);
    const uses = selectStoreUses(await readSnapshot(db));

    const removed = (label: string | null) =>
      saladLines.filter(
        (row) =>
          row.defaultStoreId === (label === null ? null : storeNamed(label).id),
      ).length;
    expect(uses.byStore[storeNamed("Marché").id]).toBeUndefined();
    expect(uses.byStore[storeNamed("Supermarché").id]).toBe(
      of("Supermarché") - removed("Supermarché"),
    );
    expect(uses.none).toBe(
      without + market - removed(null) - removed("Marché"),
    );
  });
});

describe("meals", () => {
  it("gives every day of the window, with or without meals", async () => {
    const days = selectMeals(await readSnapshot(db), START);

    expect(days.map((day) => day.date)).toEqual([
      "2026-12-21",
      "2026-12-22",
      "2026-12-23",
      "2026-12-24",
      "2026-12-25",
      "2026-12-26",
      "2026-12-27",
    ]);
    // The demo week leaves its fifth day without a meal, with a note.
    expect(days[4]).toMatchObject({
      date: "2026-12-25",
      lunch: [],
      dinner: [],
      items: { lunch: [], dinner: [] },
    });
    expect(days.flatMap((day) => [...day.lunch, ...day.dinner])).toHaveLength(
      10,
    );
    expect(countPlannedMeals(days)).toBe(
      new Set(
        data.mealDishes
          .filter((row) => row.date >= START)
          .map((row) => `${row.date} ${row.slot}`),
      ).size,
    );
  });

  it("reads another window for the history", async () => {
    const days = selectMeals(await readSnapshot(db), "2026-12-14", 7);
    expect(days.flatMap((day) => [...day.lunch, ...day.dinner])).toHaveLength(
      data.mealDishes.filter((row) => row.date < START).length,
    );
  });

  it("keeps the order in which dishes were added to a meal", async () => {
    const meal = { date: "2026-12-25", slot: "dinner" } as const;
    const added = [
      "Salade niçoise",
      "Gratin dauphinois",
      "Pâtes à la carbonara",
    ];
    for (const name of added) {
      await store.meals.addDishes(meal, [dishNamed(name).id]);
    }
    await store.meals.removeDish(meal, dishNamed("Gratin dauphinois").id);

    const day = selectMeals(await readSnapshot(db), START)[4];

    expect(day.dinner.map((entry) => entry.dish.name)).toEqual([
      "Salade niçoise",
      "Pâtes à la carbonara",
    ]);
    expect(day.dinner.every((entry) => entry.pending)).toBe(true);
    expect(day.lunch).toEqual([]);
  });

  it("puts a meal in course order, free texts in their place", async () => {
    const meal = { date: "2026-12-25", slot: "lunch" } as const;
    // Added dessert first, then a main, a text, a starter, another main.
    await store.meals.addDishes(meal, [dishNamed("Mousse au chocolat").id]);
    await store.meals.addDishes(meal, [dishNamed("Ratatouille").id]);
    await store.meals.addNote(meal, "Fromages");
    await store.meals.addDishes(meal, [dishNamed("Taboulé").id]);
    await store.meals.addDishes(meal, [dishNamed("Quiche lorraine").id]);

    const day = selectMeals(await readSnapshot(db), START)[4];

    expect(
      day.items.lunch.map((item) =>
        item.kind === "dish" ? item.dish.name : `« ${item.note.label} »`,
      ),
    ).toEqual([
      "Taboulé",
      "Ratatouille",
      "« Fromages »",
      "Quiche lorraine",
      "Mousse au chocolat",
    ]);
    expect(day.lunch.map((entry) => entry.dish.name)).toEqual([
      "Taboulé",
      "Ratatouille",
      "Quiche lorraine",
      "Mousse au chocolat",
    ]);
  });

  it("still shows a deleted dish in a past meal", async () => {
    const past = data.mealDishes.find((row) => row.date < START)!;
    await store.dishes.remove(past.dishId, { today: START });

    const snapshot = await readSnapshot(db);
    const history = selectMeals(snapshot, past.date, 1)[0];
    const week = selectMeals(snapshot, START);

    expect(
      [...history.lunch, ...history.dinner].map((entry) => [
        entry.dish.id,
        entry.dish.deletedAt === null,
      ]),
    ).toContainEqual([past.dishId, false]);
    expect(
      week
        .flatMap((day) => [...day.lunch, ...day.dinner])
        .some((entry) => entry.dish.id === past.dishId),
    ).toBe(false);
  });
});

describe("free text entries of the meals", () => {
  const meal = { date: "2026-12-25", slot: "lunch" } as const;
  const lines = (items: MealItem[]) =>
    items.map((item) =>
      item.kind === "dish" ? item.dish.name : `« ${item.note.label} »`,
    );

  it("mixes them with the dishes, in the order they were added", async () => {
    await store.meals.addDishes(meal, [dishNamed("Taboulé").id]);
    await store.meals.addNote(meal, "Restes");
    await store.meals.addDishes(meal, [dishNamed("Ratatouille").id]);
    const removed = await store.meals.addNote(meal, "Restaurant");
    await store.meals.removeNote(removed);

    const day = selectMeals(await readSnapshot(db), START)[4];

    expect(lines(day.items.lunch)).toEqual([
      "Taboulé",
      "« Restes »",
      "Ratatouille",
    ]);
    expect(day.items.lunch.every((item) => item.pending)).toBe(true);
    // The dishes alone, as before.
    expect(names(day.lunch.map((entry) => entry.dish))).toEqual([
      "Taboulé",
      "Ratatouille",
    ]);
  });

  it("count as a planned meal, and add nothing to the shopping list", async () => {
    const snapshot = await readSnapshot(db);
    const before = selectMeals(snapshot, START);
    const list = selectShoppingList(snapshot, START);
    await store.meals.addNote(meal, "Restaurant");

    const after = await readSnapshot(db);
    expect(countPlannedMeals(selectMeals(after, START))).toBe(
      countPlannedMeals(before) + 1,
    );
    expect(selectShoppingList(after, START)).toEqual(list);
  });

  it("stay in the history, after the dishes known to the server", async () => {
    const history = selectMeals(await readSnapshot(db), "2026-12-18", 3);

    expect(lines(history[0].items.lunch)).toEqual(["« Restaurant »"]);
    expect(lines(history[2].items.dinner)).toEqual(["« Restes »"]);
    expect(history[0].lunch).toEqual([]);
  });
});

describe("the notes of the meals (ticket #179)", () => {
  const empty = { date: "2026-12-25", slot: "dinner" } as const;
  const notes = async (index: number) => {
    const { remarks } = selectMeals(await readSnapshot(db), START)[index];
    const labels = (slot: "lunch" | "dinner") =>
      remarks[slot].map(({ remark }) => remark.label);
    return { lunch: labels("lunch"), dinner: labels("dinner") };
  };

  it("are given with their meal, apart from its dishes and free texts", async () => {
    const day = selectMeals(await readSnapshot(db), START)[3];
    expect(day.remarks.dinner).toMatchObject([
      { remark: { label: "6 personnes, invités" }, pending: false },
    ]);
    expect(day.items.dinner).toHaveLength(1);
  });

  it("make no planned meal, no free text already written, and nothing to buy", async () => {
    const before = await readSnapshot(db);
    await store.meals.addRemark(empty, "8 personnes");
    const after = await readSnapshot(db);

    expect(await notes(4)).toEqual({
      lunch: ["8 personnes, menu à décider"],
      dinner: ["8 personnes"],
    });
    expect(selectMeals(after, START)[4].items).toEqual({
      lunch: [],
      dinner: [],
    });
    expect(selectMeals(after, START)[4].remarks.dinner[0].pending).toBe(true);
    expect(countPlannedMeals(selectMeals(after, START))).toBe(
      countPlannedMeals(selectMeals(before, START)),
    );
    expect(selectNoteUses(after, START)).toEqual(selectNoteUses(before, START));
    expect(selectShoppingList(after, START)).toEqual(
      selectShoppingList(before, START),
    );
  });

  it("show the one in place only, not a version set aside nor one taken out", async () => {
    const id = await store.meals.addRemark(empty, "6 personnes");
    await db.mealRemarks.add({
      ...newRowDefaults(),
      id: conflictCopyId(newId()),
      ...empty,
      label: "8 personnes",
      conflictOf: id,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: "2026-12-18T18:42:00.000Z",
    });
    expect((await notes(4)).dinner).toEqual(["6 personnes"]);
    await store.meals.removeRemark(id);
    expect((await notes(4)).dinner).toEqual([]);
  });

  it("are both given when a meal has two, the oldest first", async () => {
    // Under the identifier of the dinner of Thursday, moved here (#180).
    await db.mealRemarks.update(mealRemarkId("2026-12-24", "dinner"), {
      ...empty,
      createdAt: "2026-12-18T18:42:00.000Z",
    });
    await db.mealRemarks.add({
      ...newRowDefaults(),
      id: mealRemarkId(empty.date, empty.slot),
      ...empty,
      label: "Menu à décider",
      createdAt: "2026-12-17T18:42:00.000Z",
    });
    expect((await notes(4)).dinner).toEqual([
      "Menu à décider",
      "6 personnes, invités",
    ]);
    expect((await notes(3)).dinner).toEqual([]);
    // By their time, not by their identifier.
    await db.mealRemarks.update(mealRemarkId(empty.date, empty.slot), {
      createdAt: "2026-12-19T18:42:00.000Z",
    });
    expect((await notes(4)).dinner).toEqual([
      "6 personnes, invités",
      "Menu à décider",
    ]);
  });
});

describe("last meal of each dish", () => {
  it("gives the last day before today, however long ago", async () => {
    const quiche = dishNamed("Quiche lorraine").id;
    const omelette = dishNamed("Omelette aux champignons").id;
    await store.meals.addDishes({ date: "2024-03-02", slot: "dinner" }, [
      dishNamed("Taboulé").id,
    ]);
    const last = selectLastMealDates(await readSnapshot(db), START);

    expect(last.get(quiche)).toBe("2026-12-18");
    expect(last.get(omelette)).toBe("2026-12-20");
    // Two years ago, and not today's lunch.
    expect(last.get(dishNamed("Taboulé").id)).toBe("2024-03-02");
    expect(last.has(dishNamed("Salade niçoise").id)).toBe(false);
  });

  it("forgets a meal the dish was taken out of", async () => {
    const quiche = dishNamed("Quiche lorraine").id;
    await store.meals.removeDish(
      { date: "2026-12-18", slot: "dinner" },
      quiche,
    );

    expect(selectLastMealDates(await readSnapshot(db), START).has(quiche)).toBe(
      false,
    );
  });
});

describe("use of each dish in the meals", () => {
  it("counts the meals past and planned, with the last and the next day", async () => {
    const uses = selectMealUses(await readSnapshot(db), START);

    // Three days ago, and planned in two days.
    expect(uses.get(dishNamed("Quiche lorraine").id)).toEqual({
      count: 2,
      lastDate: "2026-12-18",
      nextDate: "2026-12-23",
    });
    // Today's lunch is planned, not past.
    expect(uses.get(dishNamed("Salade niçoise").id)).toEqual({
      count: 1,
      lastDate: null,
      nextDate: START,
    });
    // In no meal at all: absent, read as « Jamais ».
    expect(uses.has(dishNamed("Mousse au chocolat").id)).toBe(false);
  });

  it("keeps the latest past day and the nearest planned one, however far", async () => {
    const taboule = dishNamed("Taboulé").id;
    await store.meals.addDishes({ date: "2023-05-14", slot: "lunch" }, [
      taboule,
    ]);
    await store.meals.addDishes({ date: "2026-11-02", slot: "dinner" }, [
      taboule,
    ]);
    await store.meals.addDishes({ date: "2027-06-01", slot: "dinner" }, [
      taboule,
    ]);

    expect(selectMealUses(await readSnapshot(db), START).get(taboule)).toEqual({
      count: 4,
      lastDate: "2026-11-02",
      nextDate: "2026-12-23",
    });
  });

  it("forgets a meal the dish was taken out of", async () => {
    const quiche = dishNamed("Quiche lorraine").id;
    await store.meals.removeDish(
      { date: "2026-12-18", slot: "dinner" },
      quiche,
    );

    expect(selectMealUses(await readSnapshot(db), START).get(quiche)).toEqual({
      count: 1,
      lastDate: null,
      nextDate: "2026-12-23",
    });
  });

  it("counts a meal once when the dish is in it twice", async () => {
    const quiche = dishNamed("Quiche lorraine");
    const line = data.mealDishes.find(
      (row) => row.dishId === quiche.id && row.date === "2026-12-18",
    )!;
    // A copy of the line set aside by a conflict, in the same meal.
    await seedLocalDb(db, {
      ...data,
      mealDishes: [...data.mealDishes, { ...line, id: newId() }],
    });

    expect(
      selectMealUses(await readSnapshot(db), START).get(quiche.id)?.count,
    ).toBe(2);
  });
});

describe("free texts already written", () => {
  it("gives each text once, the most recently used first, with its days", async () => {
    await store.meals.addNote(
      { date: "2026-12-23", slot: "lunch" },
      "restaurant ",
    );
    await store.meals.addNote({ date: "2026-12-10", slot: "dinner" }, "Restes");
    await store.meals.addNote(
      { date: "2026-12-26", slot: "lunch" },
      "Chez les parents",
    );

    expect(selectNoteUses(await readSnapshot(db), START)).toEqual([
      { label: "Restes", lastDate: "2026-12-20", nextDate: null },
      // Written last as "restaurant", in a meal to come.
      { label: "restaurant", lastDate: "2026-12-18", nextDate: "2026-12-23" },
      { label: "Chez les parents", lastDate: null, nextDate: "2026-12-26" },
    ]);
  });

  it("forgets a text that is in no meal any more", async () => {
    const snapshot = await readSnapshot(db);
    const restes = snapshot.mealNotes.find((note) => note.label === "Restes")!;
    await store.meals.removeNote(restes.id);

    expect(
      selectNoteUses(await readSnapshot(db), START).map((use) => use.label),
    ).toEqual(["Restaurant"]);
  });
});

describe("upcoming meals of a dish", () => {
  it("gives every meal from today on, however far, once and in time order", async () => {
    const dish = dishNamed("Gratin dauphinois").id;
    await store.meals.addDishes({ date: "2027-12-24", slot: "dinner" }, [dish]);
    await store.meals.addDishes({ date: "2026-12-21", slot: "lunch" }, [dish]);
    // Past, then taken out: not to come.
    await store.meals.addDishes({ date: "2026-12-20", slot: "lunch" }, [dish]);
    await store.meals.addDishes({ date: "2026-12-30", slot: "lunch" }, [dish]);
    await store.meals.removeDish({ date: "2026-12-30", slot: "lunch" }, dish);

    const planned = data.mealDishes
      .filter((row) => row.dishId === dish && row.date >= START)
      .map(({ date, slot }) => ({ date, slot }));
    expect(selectUpcomingMeals(await readSnapshot(db), dish, START)).toEqual(
      [
        { date: "2026-12-21", slot: "lunch" },
        ...planned,
        { date: "2027-12-24", slot: "dinner" },
      ].sort(
        (a, b) =>
          a.date.localeCompare(b.date) ||
          Number(a.slot === "dinner") - Number(b.slot === "dinner"),
      ),
    );
  });

  it("are exactly the meals deleting the dish takes it out of", async () => {
    const dish = dishNamed("Gratin dauphinois").id;
    await store.meals.addDishes({ date: "2027-06-01", slot: "lunch" }, [dish]);
    const upcoming = selectUpcomingMeals(await readSnapshot(db), dish, START);
    expect(upcoming.length).toBeGreaterThan(1);

    await store.dishes.remove(dish, { today: START });

    const removed = (await db.mealDishes.where("dishId").equals(dish).toArray())
      .filter((row) => row.deletedAt !== null)
      .map(({ date, slot }) => ({ date, slot }));
    expect(removed).toEqual(expect.arrayContaining(upcoming));
    expect(removed).toHaveLength(upcoming.length);
  });
});

describe("the planned period (ticket #127)", () => {
  it("lasts 7 days without a choice, then the length the household chose, for the meals and the list", async () => {
    const later = addDays(START, 10);
    const dish = dishNamed("Gratin dauphinois").id;
    await store.meals.addDishes({ date: later, slot: "dinner" }, [dish]);
    const gratin = data.dishIngredients.filter(
      (line) => line.dishId === dish,
    ).length;
    const plannedOn = (list: ReturnType<typeof selectShoppingList>) =>
      list.lines
        .flatMap((line) => line.sources)
        .filter((source) => source.kind === "planned" && source.date === later)
        .length;

    let snapshot = await readSnapshot(db);
    expect(selectPlanLength(snapshot)).toBe(7);
    expect(selectMeals(snapshot, START)).toHaveLength(7);
    expect(plannedOn(selectShoppingList(snapshot, START))).toBe(0);

    await store.settings.setPlanLength(14);
    snapshot = await readSnapshot(db);
    expect(selectPlanLength(snapshot)).toBe(14);
    const days = selectMeals(snapshot, START);
    expect(days.map((day) => day.date)).toEqual(
      Array.from({ length: 14 }, (_, index) => addDays(START, index)),
    );
    expect(plannedOn(selectShoppingList(snapshot, START))).toBe(gratin);
    // A length given still wins: the meal picker reads one day.
    expect(selectMeals(snapshot, later, 1)).toHaveLength(1);

    // Shorter again: the meal is kept, out of the period and the list.
    await store.settings.setPlanLength(7);
    snapshot = await readSnapshot(db);
    expect(plannedOn(selectShoppingList(snapshot, START))).toBe(0);
    expect(
      snapshot.mealDishes.some(
        (row) => row.date === later && row.deletedAt === null,
      ),
    ).toBe(true);
  });
});

describe("shopping list", () => {
  it("groups the lines by store, articles without store last", async () => {
    const list = selectShoppingList(await readSnapshot(db), START);

    expect(
      list.sections.map((section) => section.store?.label ?? null),
    ).toEqual(["Supermarché", "Marché", "Boulangerie", null]);
    expect(list.sections.flatMap((section) => section.lines)).toHaveLength(
      list.lines.length,
    );
    expect(list.remainingCount).toBe(
      list.lines.filter((line) => !line.checked).length,
    );
    expect(list.remainingCount).toBeLessThan(list.lines.length);
  });

  it("counts « pas urgent » apart from the articles to buy (ticket #138)", async () => {
    const before = selectShoppingList(await readSnapshot(db), START);
    const line = before.lines.find((candidate) => !candidate.checked)!;

    await store.shopping.setNotUrgent(line, true);
    const after = selectShoppingList(await readSnapshot(db), START);

    // The badge of the Courses tab counts the articles to buy only.
    expect(after.remainingCount).toBe(before.remainingCount - 1);
    expect(after.notUrgentCount).toBe(1);
  });

  it("follows a check made through the store", async () => {
    const before = selectShoppingList(await readSnapshot(db), START);
    const line = before.lines.find(
      (candidate) => !candidate.checked && candidate.sources.length > 1,
    )!;

    await store.shopping.setChecked(line, true);
    const after = selectShoppingList(await readSnapshot(db), START);

    expect(after.lines.find((l) => l.key === line.key)?.checked).toBe(true);
    expect(after.remainingCount).toBe(before.remainingCount - 1);

    await store.shopping.setChecked(line, false);
    expect(
      selectShoppingList(await readSnapshot(db), START).remainingCount,
    ).toBe(before.remainingCount);
  });

  it("moves a line to another store for this list only", async () => {
    const bakery = storeNamed("Boulangerie");
    const before = selectShoppingList(await readSnapshot(db), START);
    const line = before.lines.find(
      (candidate) =>
        candidate.storeId === storeNamed("Marché").id &&
        candidate.sources.every((source) => source.kind === "planned"),
    )!;

    await store.shopping.moveToStore(line, bakery.id);
    const after = selectShoppingList(await readSnapshot(db), START);

    expect(
      after.lines.find((l) => l.label === line.label && l.storeId === bakery.id)
        ?.sources,
    ).toHaveLength(line.sources.length);
    // The default store of the ingredients has not changed.
    const byId = (a: { id: string }, b: { id: string }) =>
      a.id.localeCompare(b.id);
    expect((await db.dishIngredients.toArray()).sort(byId)).toEqual(
      [...data.dishIngredients].sort(byId),
    );
  });

  it("says where a moved line comes from, and flags it until it is sent", async () => {
    const market = storeNamed("Marché");
    const bakery = storeNamed("Boulangerie");
    const before = selectShoppingList(await readSnapshot(db), START);
    const line = before.lines.find(
      (candidate) =>
        candidate.storeId === market.id &&
        candidate.sources.every((source) => source.kind === "planned"),
    )!;
    expect(line).toMatchObject({
      usualStoreId: market.id,
      movedFrom: null,
      pending: false,
      manualItem: null,
    });

    await store.shopping.moveToStore(line, bakery.id);
    const moved = selectShoppingList(await readSnapshot(db), START).lines.find(
      (candidate) =>
        candidate.label === line.label && candidate.storeId === bakery.id,
    )!;

    expect(moved.movedFrom?.store?.label).toBe("Marché");
    expect(moved.usualStoreId).toBe(market.id);
    expect(moved.pending).toBe(true);
  });

  it("drops an article typed by hand the day after it was checked", async () => {
    const earlier = createLocalStore(db, {
      now: () => new Date(2026, 11, 20, 18),
    });
    const today = createLocalStore(db, {
      now: () => new Date(2026, 11, 21, 9),
    });
    const old = await earlier.shopping.addItem({
      label: "Piles",
      storeId: null,
    });
    const fresh = await today.shopping.addItem({
      label: "Sacs poubelle",
      storeId: null,
    });
    for (const [writer, id] of [
      [earlier, old],
      [today, fresh],
    ] as const) {
      const line = selectShoppingList(await readSnapshot(db), START).lines.find(
        (candidate) => candidate.sources.some((source) => source.itemId === id),
      )!;
      await writer.shopping.setChecked(line, true);
    }

    const lines = selectShoppingList(await readSnapshot(db), START).lines;
    // Checked on 20 December: gone on the 21st.
    expect(lines.map((line) => line.label)).not.toContain("Piles");
    // Checked today: stays, with its row.
    const kept = lines.find((line) => line.label === "Sacs poubelle")!;
    expect(kept.checked).toBe(true);
    expect(kept.manualItem?.id).toBe(fresh);
    expect(kept.usualStoreId).toBeUndefined();
    // Still there when reading the 20th.
    expect(
      selectShoppingList(await readSnapshot(db), "2026-12-20").lines.map(
        (line) => line.label,
      ),
    ).toContain("Piles");
  });

  it("puts the articles of a deleted store with those without store", async () => {
    const market = storeNamed("Marché");
    const before = selectShoppingList(await readSnapshot(db), START);
    await store.stores.remove(market.id);
    const after = selectShoppingList(await readSnapshot(db), START);

    expect(
      after.sections.map((section) => section.store?.label ?? null),
    ).toEqual(["Supermarché", "Boulangerie", null]);
    expect(after.lines.some((line) => line.storeId === market.id)).toBe(false);
    expect(
      after.lines.reduce((count, line) => count + line.sources.length, 0),
    ).toBe(
      before.lines.reduce((count, line) => count + line.sources.length, 0),
    );
  });

  it("drops the ingredients of a dish taken out of the week", async () => {
    const mealDish = data.mealDishes.find((row) => row.date === START)!;
    const before = selectShoppingList(await readSnapshot(db), START);
    await store.meals.removeDish(mealDish, mealDish.dishId);
    const after = selectShoppingList(await readSnapshot(db), START);

    const sources = (list: typeof before) =>
      list.lines.flatMap((line) => line.sources).length;
    expect(sources(after)).toBe(
      sources(before) -
        data.dishIngredients.filter((line) => line.dishId === mealDish.dishId)
          .length,
    );
  });

  it("puts a dish without ingredient in its store, then the default one once its store is deleted (ticket #124)", async () => {
    const baker = storeNamed("Boulangerie");
    const market = storeNamed("Marché");
    await store.stores.setDefault(market.id);
    const pizza = await store.dishes.save({
      name: "Pizza",
      defaultStoreId: baker.id,
      categoryIds: [],
      ingredients: [],
    });
    await store.meals.addDishes({ date: START, slot: "dinner" }, [pizza]);
    const pizzaLine = async () =>
      selectShoppingList(await readSnapshot(db), START).lines.find(
        (line) => line.label === "Pizza",
      );

    expect(await pizzaLine()).toMatchObject({
      storeId: baker.id,
      usualStoreId: baker.id,
      movedFrom: null,
    });
    // Its store deleted: as if it had none, until the deletion is undone.
    await store.stores.remove(baker.id);
    expect(await pizzaLine()).toMatchObject({
      storeId: market.id,
      usualStoreId: market.id,
    });
    expect((await db.dishes.get(pizza))?.defaultStoreId).toBe(baker.id);
    expect(
      selectDishes(await readSnapshot(db)).find((dish) => dish.id === pizza)
        ?.defaultStore,
    ).toBeNull();
  });

  it("counts the dishes without ingredient of each store, not those with ingredients (ticket #124)", async () => {
    const baker = storeNamed("Boulangerie");
    for (const [name, ingredients] of [
      ["Pizza", []],
      ["Sushis", []],
      ["Quiche", [{ label: "Pâte", defaultStoreId: null }]],
    ] as const) {
      await store.dishes.save({
        name,
        defaultStoreId: baker.id,
        categoryIds: [],
        ingredients: [...ingredients],
      });
    }
    // A conflict copy of a dish, set aside by the server, does not count.
    const pizza = (await db.dishes.toArray()).find((d) => d.name === "Pizza")!;
    await db.dishes.add(conflictCopyOf(pizza, "Pizza maison"));
    expect(
      selectStoreUses(await readSnapshot(db)).dishesByStore[baker.id],
    ).toBe(2);
  });
});

describe("selectRememberedItems (ticket #139)", () => {
  it("counts a row not sent yet, without createdAt, as the most recent", async () => {
    // Sent long ago, with the date the server gave it.
    await db.shoppingItems.put({
      ...newRowDefaults(),
      id: newId(),
      kind: "manual",
      label: "Lessive",
      mealDishId: null,
      dishIngredientId: null,
      storeId: storeNamed("Supermarché").id,
      storeOverridden: false,
      checked: true,
      checkedAt: "2026-11-07T18:00:00.000Z",
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
      createdAt: "2026-11-07T09:00:00.000Z",
      updatedAt: "2026-11-07T18:00:00.000Z",
    });
    await store.shopping.addItem({
      label: "lessive",
      storeId: storeNamed("Marché").id,
    });
    await store.shopping.addItem({
      label: "Lessive ",
      storeId: storeNamed("Boulangerie").id,
    });

    const lessive = selectRememberedItems(await readSnapshot(db)).find(
      (item) => item.key === "lessive",
    );
    expect(lessive).toEqual({
      key: "lessive",
      label: "Lessive",
      search: "lessive",
      storeId: storeNamed("Boulangerie").id,
      count: 3,
    });
  });
});

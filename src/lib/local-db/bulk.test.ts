import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { dishCategoryId, mealDishId } from "@/lib/model/ids";

import type { LocalDb } from "./db";
import { DeviceSignedOutError, markSignedOut } from "./meta";
import { listPendingMutations } from "./mutations";
import { createLocalStore, type LocalStore } from "./store";
import { createTestDb } from "./testing";
import { RowNotFoundError } from "./write";

const NOW = "2026-12-20T10:00:00.000Z";
const TODAY = "2026-12-21";
const YESTERDAY = "2026-12-20";
const TOMORROW = "2026-12-22";

let db: LocalDb;
let store: LocalStore;

beforeEach(() => {
  db = createTestDb();
  store = createLocalStore(db, { now: () => new Date(NOW) });
});

afterEach(async () => {
  await db.delete();
});

const mutations = () => listPendingMutations(db);
/** As if the queue had been sent: the server has the rows. */
const sent = () => db.mutations.clear();

async function dish(name: string, categoryIds: string[] = []) {
  return store.dishes.save({ name, categoryIds, ingredients: [] });
}

async function notebook() {
  const quick = await store.categories.create({ label: "Rapide" });
  const cold = await store.categories.create({ label: "Froid" });
  const gratin = await dish("Gratin dauphinois", [quick]);
  const salad = await dish("Salade niçoise", [cold]);
  const soup = await dish("Soupe de potiron");
  await sent();
  return { quick, cold, gratin, salad, soup };
}

const isLink = async (dishId: string, categoryId: string) =>
  (await db.dishCategories.get(dishCategoryId(dishId, categoryId)))
    ?.deletedAt === null;

describe("adding a category to several dishes", () => {
  it("writes a link for the dishes without it only, in one gesture", async () => {
    const { quick, gratin, salad, soup } = await notebook();

    const result = await store.dishes.addCategory([gratin, salad, soup], quick);

    expect(result.count).toBe(2);
    expect(await isLink(salad, quick)).toBe(true);
    expect(await isLink(soup, quick)).toBe(true);
    const queued = await mutations();
    expect(
      queued.map((mutation) => [mutation.table, mutation.type, mutation.rowId]),
    ).toEqual([
      ["dishCategories", "create", dishCategoryId(salad, quick)],
      ["dishCategories", "create", dishCategoryId(soup, quick)],
    ]);
    // One gesture: one batch.
    expect(new Set(queued.map((mutation) => mutation.batchId)).size).toBe(1);
  });

  it("brings back a link taken off earlier, as the form does", async () => {
    const { cold, salad } = await notebook();
    await store.dishes.removeCategory([salad], cold);
    await sent();

    await store.dishes.addCategory([salad], cold);

    expect(await mutations()).toMatchObject([
      {
        table: "dishCategories",
        type: "update",
        rowId: dishCategoryId(salad, cold),
        fields: { deletedAt: null },
      },
    ]);
  });

  it("writes nothing when every dish has it", async () => {
    const { quick, gratin } = await notebook();
    expect(await store.dishes.addCategory([gratin], quick)).toEqual({
      count: 0,
      changes: [],
    });
    expect(await mutations()).toEqual([]);
  });
});

describe("taking a category off several dishes", () => {
  it("deletes the links of the dishes that have it only", async () => {
    const { quick, gratin, salad, soup } = await notebook();
    await store.dishes.addCategory([soup], quick);
    await sent();

    const result = await store.dishes.removeCategory(
      [gratin, salad, soup],
      quick,
    );

    expect(result.count).toBe(2);
    expect(await isLink(gratin, quick)).toBe(false);
    expect(await isLink(soup, quick)).toBe(false);
    expect(
      (await mutations()).map((mutation) => [mutation.type, mutation.rowId]),
    ).toEqual([
      ["delete", dishCategoryId(gratin, quick)],
      ["delete", dishCategoryId(soup, quick)],
    ]);
  });
});

describe("setting the course of several dishes", () => {
  it("changes the course of the dishes that have another one only", async () => {
    const { gratin, salad, soup } = await notebook();
    await store.dishes.setCourse([salad], "starter");
    await sent();

    const result = await store.dishes.setCourse(
      [gratin, salad, soup],
      "starter",
    );

    expect(result.count).toBe(2);
    expect(await mutations()).toMatchObject([
      {
        table: "dishes",
        type: "update",
        rowId: gratin,
        fields: { course: "starter" },
      },
      {
        table: "dishes",
        type: "update",
        rowId: soup,
        fields: { course: "starter" },
      },
    ]);
  });
});

describe("deleting several dishes", () => {
  it("follows the rule of one deletion: upcoming meals lose them, past ones keep them", async () => {
    const { gratin, salad, soup } = await notebook();
    await store.meals.addDishes({ date: YESTERDAY, slot: "dinner" }, [gratin]);
    await store.meals.addDishes({ date: TODAY, slot: "dinner" }, [
      gratin,
      soup,
    ]);
    await store.meals.addDishes({ date: TOMORROW, slot: "lunch" }, [salad]);
    await sent();

    const result = await store.dishes.removeMany([gratin, soup], {
      today: TODAY,
    });

    expect(result.count).toBe(2);
    expect((await db.dishes.get(gratin))?.deletedAt).toBe(NOW);
    expect((await db.dishes.get(soup))?.deletedAt).toBe(NOW);
    expect((await db.dishes.get(salad))?.deletedAt).toBeNull();
    const meal = (date: string, slot: "lunch" | "dinner", id: string) =>
      db.mealDishes.get(mealDishId(date, slot, id));
    expect((await meal(YESTERDAY, "dinner", gratin))?.deletedAt).toBeNull();
    expect((await meal(TODAY, "dinner", gratin))?.deletedAt).toBe(NOW);
    expect((await meal(TODAY, "dinner", soup))?.deletedAt).toBe(NOW);
    expect((await meal(TOMORROW, "lunch", salad))?.deletedAt).toBeNull();
    expect(
      (await mutations()).map((mutation) => [mutation.table, mutation.type]),
    ).toEqual([
      ["dishes", "delete"],
      ["mealDishes", "delete"],
      ["dishes", "delete"],
      ["mealDishes", "delete"],
    ]);
  });

  it("leaves out a dish already deleted, here or on the other device", async () => {
    const { gratin, salad } = await notebook();
    await store.dishes.remove(gratin, { today: TODAY });
    await sent();

    const result = await store.dishes.removeMany([gratin, salad], {
      today: TODAY,
    });

    expect(result.count).toBe(1);
    expect(await mutations()).toMatchObject([{ rowId: salad, type: "delete" }]);
  });
});

describe("a dish given twice", () => {
  it("is changed once, and counted once", async () => {
    const { quick, gratin, salad } = await notebook();
    await store.meals.addDishes({ date: TOMORROW, slot: "lunch" }, [salad]);
    await sent();

    const results = [
      await store.dishes.addCategory([salad, salad], quick),
      await store.dishes.removeCategory([gratin, gratin], quick),
      await store.dishes.setCourse([salad, salad], "dessert"),
      await store.dishes.removeMany([salad, salad], { today: TODAY }),
    ];

    expect(results.map((result) => result.count)).toEqual([1, 1, 1, 1]);
    expect(results.map((result) => result.changes.length)).toEqual([
      // The deletion: the dish and its upcoming meal.
      1, 1, 1, 2,
    ]);
    // The link, its removal, the course, the dish and its upcoming meal.
    expect(await mutations()).toHaveLength(5);
  });
});

describe("a signed-out device", () => {
  it("refuses a bulk action and its undo, writing nothing", async () => {
    const { quick, salad } = await notebook();
    const added = await store.dishes.addCategory([salad], quick);
    await sent();
    await markSignedOut(db, { revocationPending: false });

    await expect(
      store.dishes.addCategory([salad], quick),
    ).rejects.toBeInstanceOf(DeviceSignedOutError);
    await expect(store.dishes.undo(added.changes)).rejects.toBeInstanceOf(
      DeviceSignedOutError,
    );
    expect(await mutations()).toEqual([]);
  });
});

describe("all or nothing", () => {
  it("writes nothing when a dish is unknown", async () => {
    const { quick, salad } = await notebook();
    await expect(
      store.dishes.addCategory(
        [salad, "00000000-0000-4000-8000-000000000000"],
        quick,
      ),
    ).rejects.toBeInstanceOf(RowNotFoundError);
    expect(await isLink(salad, quick)).toBe(false);
    expect(await mutations()).toEqual([]);
  });

  it("writes nothing for a category deleted meanwhile", async () => {
    const { cold, gratin } = await notebook();
    await store.categories.remove(cold);
    await sent();
    await expect(
      store.dishes.addCategory([gratin], cold),
    ).rejects.toBeInstanceOf(RowNotFoundError);
    expect(await mutations()).toEqual([]);
  });
});

describe("undoing a bulk action", () => {
  it("puts back the categories, in one gesture", async () => {
    const { quick, gratin, salad, soup } = await notebook();
    const added = await store.dishes.addCategory([gratin, salad, soup], quick);
    await sent();

    await store.dishes.undo(added.changes);

    expect(await isLink(gratin, quick)).toBe(true);
    expect(await isLink(salad, quick)).toBe(false);
    expect(await isLink(soup, quick)).toBe(false);
    const queued = await mutations();
    expect(queued.map((mutation) => mutation.type)).toEqual([
      "delete",
      "delete",
    ]);
    expect(new Set(queued.map((mutation) => mutation.batchId)).size).toBe(1);
  });

  it("puts back each course as it was", async () => {
    const { gratin, salad } = await notebook();
    await store.dishes.setCourse([salad], "starter");
    const set = await store.dishes.setCourse([gratin, salad], "dessert");

    await store.dishes.undo(set.changes);

    expect((await db.dishes.get(gratin))?.course).toBe("main");
    expect((await db.dishes.get(salad))?.course).toBe("starter");
  });

  it("brings the deleted dishes back with their upcoming meals, and only those", async () => {
    const { gratin, soup } = await notebook();
    await store.meals.addDishes({ date: TODAY, slot: "dinner" }, [gratin]);
    await store.meals.addDishes({ date: TOMORROW, slot: "lunch" }, [gratin]);
    // Taken out of this meal before, by hand: it stays out.
    await store.meals.addDishes({ date: TOMORROW, slot: "dinner" }, [gratin]);
    await store.meals.removeDish({ date: TOMORROW, slot: "dinner" }, gratin);
    const removed = await store.dishes.removeMany([gratin, soup], {
      today: TODAY,
    });
    await sent();

    await store.dishes.undo(removed.changes);

    expect((await db.dishes.get(gratin))?.deletedAt).toBeNull();
    expect((await db.dishes.get(soup))?.deletedAt).toBeNull();
    const live = async (date: string, slot: "lunch" | "dinner") =>
      (await db.mealDishes.get(mealDishId(date, slot, gratin)))?.deletedAt ===
      null;
    expect(await live(TODAY, "dinner")).toBe(true);
    expect(await live(TOMORROW, "lunch")).toBe(true);
    expect(await live(TOMORROW, "dinner")).toBe(false);
    // The dishes come back before their meals.
    const queued = (await mutations()).map(
      (mutation) => `${mutation.table} ${mutation.rowId}`,
    );
    expect(queued.slice(0, 2)).toEqual([`dishes ${gratin}`, `dishes ${soup}`]);
    expect(queued.slice(2).sort()).toEqual(
      [
        `mealDishes ${mealDishId(TODAY, "dinner", gratin)}`,
        `mealDishes ${mealDishId(TOMORROW, "lunch", gratin)}`,
      ].sort(),
    );
  });

  it("leaves alone what changed since, here or after a sync", async () => {
    const { quick, gratin, salad, soup } = await notebook();
    const set = await store.dishes.setCourse([gratin, salad], "dessert");
    const added = await store.dishes.addCategory([salad, soup], quick);
    await sent();
    // Since: the form takes « Rapide » off the soup, and a sync brings the
    // course of the gratin chosen on the other device.
    await store.dishes.save({
      name: "Soupe de potiron",
      id: soup,
      categoryIds: [],
      ingredients: [],
    });
    await db.dishes.update(gratin, { course: "starter" });
    await sent();

    await store.dishes.undo(set.changes);
    await store.dishes.undo(added.changes);

    expect((await db.dishes.get(gratin))?.course).toBe("starter");
    expect((await db.dishes.get(salad))?.course).toBe("main");
    expect(await isLink(salad, quick)).toBe(false);
    expect(await isLink(soup, quick)).toBe(false);
    expect(
      (await mutations()).map((mutation) => [mutation.rowId, mutation.type]),
    ).toEqual([
      [salad, "update"],
      [dishCategoryId(salad, quick), "delete"],
    ]);
  });

  it("writes nothing on a dish deleted since by the other device", async () => {
    const { quick, salad } = await notebook();
    const added = await store.dishes.addCategory([salad], quick);
    const set = await store.dishes.setCourse([salad], "dessert");
    await sent();
    // A sync brings the deletion made on the other device.
    await db.dishes.update(salad, { deletedAt: "2026-12-20T11:00:00.000Z" });

    await store.dishes.undo([...added.changes, ...set.changes]);

    expect(await mutations()).toEqual([]);
  });

  it("leaves a link off when its category was deleted since", async () => {
    const { cold, salad } = await notebook();
    const removed = await store.dishes.removeCategory([salad], cold);
    await store.categories.remove(cold);
    await sent();

    await store.dishes.undo(removed.changes);

    expect(await isLink(salad, cold)).toBe(false);
    expect(await mutations()).toEqual([]);
  });

  it("leaves the meals of a dish someone else brought back meanwhile", async () => {
    const { gratin } = await notebook();
    await store.meals.addDishes({ date: TOMORROW, slot: "lunch" }, [gratin]);
    const removed = await store.dishes.removeMany([gratin], { today: TODAY });
    await sent();
    // A sync brings the dish back, restored on the other device alone.
    await db.dishes.update(gratin, { deletedAt: null });

    await store.dishes.undo(removed.changes);

    expect(
      (await db.mealDishes.get(mealDishId(TOMORROW, "lunch", gratin)))
        ?.deletedAt,
    ).toBe(NOW);
    expect(await mutations()).toEqual([]);
  });

  it("does nothing twice", async () => {
    const { quick, salad } = await notebook();
    const added = await store.dishes.addCategory([salad], quick);
    await store.dishes.undo(added.changes);
    await sent();

    await store.dishes.undo(added.changes);

    expect(await mutations()).toEqual([]);
  });
});

describe("a bulk action on the whole notebook", () => {
  it("changes 200 dishes in one gesture, and undoes it in one", async () => {
    const quick = await store.categories.create({ label: "Rapide" });
    const ids: string[] = [];
    for (let index = 0; index < 200; index += 1) {
      ids.push(await dish(`Plat ${index + 1}`));
    }
    await store.meals.addDishes(
      { date: TOMORROW, slot: "lunch" },
      ids.slice(0, 50),
    );
    await sent();

    const added = await store.dishes.addCategory(ids, quick);
    expect(added.count).toBe(200);
    const removed = await store.dishes.removeMany(ids, { today: TODAY });
    expect(removed.count).toBe(200);
    // 200 links, then 200 dishes and the 50 meals they leave.
    expect(await mutations()).toHaveLength(450);
    await sent();

    await store.dishes.undo(removed.changes);
    expect(
      await db.dishes.filter((row) => row.deletedAt === null).count(),
    ).toBe(200);
    expect(
      await db.mealDishes.filter((row) => row.deletedAt === null).count(),
    ).toBe(50);
    expect(await mutations()).toHaveLength(250);
  });
});

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ZodError } from "zod";

import { buildDemoData } from "@/lib/model/demo-data";
import {
  dishCategoryId,
  householdSettingsId,
  mealDishId,
  mealRemarkId,
  newId,
  plannedShoppingItemId,
  regularItemId,
  shoppingDishId,
} from "@/lib/model/ids";
import { INITIAL_CATEGORIES } from "@/lib/model/initial-data";
import { normalizeLabel } from "@/lib/model/labels";
import { newRowDefaults, ROW_SCHEMAS, type Dataset } from "@/lib/model/schema";
import type { ShoppingLineSource } from "@/lib/model/shopping-list";
import { TABLE_NAMES } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { addInitialCategories } from "./init";
import {
  advanceCursor,
  DeviceLockedError,
  markSignedOut,
  readRegularChecks,
  storeRegularCheck,
} from "./meta";
import {
  acknowledgeMutations,
  countPendingChanges,
  countPendingMutations,
  listPendingMutations,
  listPendingRowIds,
} from "./mutations";
import {
  readSnapshot,
  selectRegularItems,
  selectShoppingList,
  selectStoreUses,
} from "./queries";
import { seedLocalDb } from "./seed";
import { createLocalStore, type LocalStore } from "./store";
import { createTestDb, readDataset, replayMutations } from "./testing";
import { RowNotFoundError, write } from "./write";

const NOW = "2026-12-20T10:00:00.000Z";
const TODAY = "2026-12-21";
const MONDAY_DINNER = { date: TODAY, slot: "dinner" } as const;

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

async function newDish(name = "Tarte aux pommes"): Promise<string> {
  return store.dishes.save({ name, categoryIds: [], ingredients: [] });
}

describe("atomicity of a write and its mutation", () => {
  it("queues one mutation for the row it creates", async () => {
    const id = await store.categories.create({ label: "  Végétarien " });

    expect(await db.categories.get(id)).toMatchObject({
      label: "Végétarien",
      serverVersion: null,
      deletedAt: null,
    });
    expect(await mutations()).toEqual([
      {
        seq: expect.any(Number),
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        batchId: expect.stringMatching(/^[0-9a-f-]{36}$/),
        table: "categories",
        rowId: id,
        type: "create",
        fields: { label: "Végétarien", color: "sage", icon: null },
        baseVersion: 0,
        knownVersion: 0,
        actedAt: NOW,
      },
    ]);
  });

  it("records what the device had received from the server at that moment", async () => {
    await store.categories.create({ label: "Avant" });
    await advanceCursor(db, 42);
    await store.categories.create({ label: "Après" });
    // The cursor never goes back.
    await advanceCursor(db, 7);
    await store.categories.create({ label: "Encore après" });

    expect(
      (await mutations()).map((mutation) => mutation.knownVersion),
    ).toEqual([0, 42, 42]);
  });

  it.each([
    { from: "without a form", seen: undefined, versions: [30, 42] },
    {
      from: "from a form that showed an older version",
      seen: { cursor: 20, versionOf: () => 10 },
      versions: [10, 20],
    },
    {
      from: "from a form that showed the version of now",
      seen: { cursor: 42, versionOf: () => 30 },
      versions: [30, 42],
    },
    {
      // The row is what the device has: a form never knows more than it.
      from: "from a form that says a later version",
      seen: { cursor: 99, versionOf: () => 99 },
      versions: [30, 42],
    },
  ])(
    "gives a change and a deletion the versions known, $from",
    async ({ seen, versions: [baseVersion, knownVersion] }) => {
      const id = await newDish();
      await acknowledgeMutations(
        db,
        (await mutations()).map((mutation) => mutation.id),
      );
      await db.dishes.update(id, { serverVersion: 30 });
      await advanceCursor(db, 42);

      await write(
        db,
        async (tx) => {
          await tx.update("dishes", id, { name: "Tarte fine" });
          await tx.remove("dishes", id);
        },
        { seen },
      );

      expect(await mutations()).toMatchObject([
        { type: "update", baseVersion, knownVersion },
        { type: "delete", baseVersion, knownVersion },
      ]);
    },
  );

  it("stores nothing at all when a gesture fails halfway", async () => {
    const saving = store.dishes.save({
      name: "Tarte aux pommes",
      categoryIds: [INITIAL_CATEGORIES[0].id],
      ingredients: [
        { label: "Pommes", defaultStoreId: null },
        { label: "   ", defaultStoreId: null },
      ],
    });

    await expect(saving).rejects.toBeInstanceOf(ZodError);
    expect(await db.dishes.count()).toBe(0);
    expect(await db.dishCategories.count()).toBe(0);
    expect(await db.dishIngredients.count()).toBe(0);
    expect(await countPendingMutations(db)).toBe(0);
  });

  it("queues nothing for a row that does not exist", async () => {
    await expect(
      store.categories.rename(INITIAL_CATEGORIES[0].id, "Express"),
    ).rejects.toBeInstanceOf(RowNotFoundError);
    expect(await countPendingMutations(db)).toBe(0);
  });

  it("queues exactly what changed: replaying the queue rebuilds the rows", async () => {
    const initial: Dataset = buildDemoData(TODAY);
    await seedLocalDb(db, initial);
    const [supermarket, market, bakery] = initial.stores;
    const gratin = initial.dishes.find(
      (dish) => dish.name === "Gratin dauphinois",
    )!;
    const lines = initial.dishIngredients.filter(
      (line) => line.dishId === gratin.id,
    );

    // A session that touches every kind of row.
    const vegetarian = await store.categories.create({ label: "Végétarien" });
    await store.categories.rename(INITIAL_CATEGORIES[0].id, "Express");
    await store.categories.remove(INITIAL_CATEGORIES[1].id);
    const grocer = await store.stores.create({ label: "Épicerie" });
    await store.stores.move(bakery.id, 0);
    await store.stores.remove(market.id);
    await store.dishes.save({
      id: gratin.id,
      name: "Gratin de mamie",
      categoryIds: [vegetarian],
      ingredients: [
        { ...lines[2], defaultStoreId: grocer },
        { id: lines[0].id, label: "Pommes de terre", defaultStoreId: null },
        { label: "Muscade", defaultStoreId: supermarket.id },
      ],
    });
    const soup = await store.dishes.save({
      name: "Soupe de courge",
      categoryIds: [INITIAL_CATEGORIES[0].id],
      ingredients: [{ label: "Courge", defaultStoreId: null }],
    });
    await store.meals.addDishes(MONDAY_DINNER, [soup, gratin.id]);
    await store.meals.removeDish(MONDAY_DINNER, soup);
    await store.meals.addDishes(MONDAY_DINNER, [soup]);
    await store.dishes.remove(initial.dishes[1].id, { today: TODAY });
    const salt = await store.shopping.addItem({ label: "Sel", storeId: null });
    await store.shopping.updateItem(salt, { storeId: supermarket.id });
    await store.shopping.setChecked(
      {
        sources: [
          { kind: "manual", itemId: salt, checked: false, notUrgent: false },
        ],
      },
      true,
    );
    await store.shopping.removeItem(initial.shoppingItems[0].id);
    await store.shopping.removeItem(salt);
    await store.shopping.restoreItem(salt);

    const replayed = replayMutations(initial, await mutations());
    const actual = await readDataset(db);
    let compared = 0;
    for (const table of TABLE_NAMES) {
      for (const row of actual[table]) {
        // Every stored row is valid, and equal to what the queue describes.
        expect(ROW_SCHEMAS[table].parse(row), table).toEqual(row);
        const { createdAt, updatedAt, serverVersion, ...written } = row;
        expect(replayed.get(row.id), `${table} ${row.id}`).toMatchObject(
          written,
        );
        expect([createdAt, updatedAt, serverVersion]).toEqual([
          null,
          null,
          null,
        ]);
        compared++;
      }
    }
    expect(compared).toBe(replayed.size);
  });
});

describe("updates", () => {
  it("queues only the fields that changed", async () => {
    const id = await store.stores.create({ label: "Marché" });
    await store.stores.rename(id, "Marché du samedi");

    const [, update] = await mutations();
    expect(update).toMatchObject({
      type: "update",
      table: "stores",
      rowId: id,
      fields: { label: "Marché du samedi" },
    });
    expect(Object.keys(update.fields)).toEqual(["label"]);
  });

  it("queues nothing when the value does not change", async () => {
    const id = await store.stores.create({ label: "Marché" });
    await store.stores.rename(id, "  Marché ");
    expect(await countPendingMutations(db)).toBe(1);
  });

  it("carries the version of the row known when the gesture was made", async () => {
    const [category] = INITIAL_CATEGORIES;
    // A row as the server sent it.
    await db.categories.add({
      id: category.id,
      label: category.label,
      color: category.color,
      icon: category.icon,
      createdAt: "2026-12-01T08:00:00.000Z",
      updatedAt: "2026-12-10T08:00:00.000Z",
      serverVersion: 42,
      deletedAt: null,
      conflictOf: null,
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });

    await store.categories.rename(category.id, "Express");
    await store.categories.remove(category.id);

    expect(
      (await mutations()).map(({ type, baseVersion }) => [type, baseVersion]),
    ).toEqual([
      ["update", 42],
      ["delete", 42],
    ]);
    // Only the server changes the version.
    expect((await db.categories.get(category.id))?.serverVersion).toBe(42);
  });

  it("refuses an invalid value and keeps the row", async () => {
    const id = await store.stores.create({ label: "Marché" });
    await expect(store.stores.rename(id, "")).rejects.toBeInstanceOf(ZodError);
    expect((await db.stores.get(id))?.label).toBe("Marché");
    expect(await countPendingMutations(db)).toBe(1);
  });
});

describe("logical deletion", () => {
  it("marks the row instead of deleting it", async () => {
    const id = await store.categories.create({ label: "Végétarien" });
    await store.categories.remove(id);

    expect(await db.categories.get(id)).toMatchObject({
      label: "Végétarien",
      deletedAt: NOW,
    });
    const [, deletion] = await mutations();
    expect(deletion).toMatchObject({ type: "delete", rowId: id, fields: {} });
  });

  it("deletes once", async () => {
    const id = await store.categories.create({ label: "Végétarien" });
    await store.categories.remove(id);
    await store.categories.remove(id);
    expect(await countPendingMutations(db)).toBe(2);
  });

  it("does not cascade to the children of the row", async () => {
    const category = await store.categories.create({ label: "Végétarien" });
    const dish = await store.dishes.save({
      name: "Dahl",
      categoryIds: [category],
      ingredients: [{ label: "Lentilles corail", defaultStoreId: null }],
    });
    await store.categories.remove(category);
    await store.dishes.remove(dish);

    expect(await db.dishCategories.toArray()).toMatchObject([
      { deletedAt: null },
    ]);
    expect(await db.dishIngredients.toArray()).toMatchObject([
      { deletedAt: null },
    ]);
  });

  it("takes a deleted dish out of the coming meals and keeps the past ones", async () => {
    const dish = await newDish();
    await store.meals.addDishes({ date: "2026-12-18", slot: "lunch" }, [dish]);
    await store.meals.addDishes({ date: TODAY, slot: "lunch" }, [dish]);
    await store.meals.addDishes({ date: "2026-12-24", slot: "dinner" }, [dish]);

    await store.dishes.remove(dish, { today: TODAY });

    const byDate = Object.fromEntries(
      (await db.mealDishes.toArray()).map((row) => [row.date, row.deletedAt]),
    );
    expect(byDate).toEqual({
      "2026-12-18": null,
      [TODAY]: NOW,
      "2026-12-24": NOW,
    });
    // One gesture: the dish and its two coming meals.
    const last = (await mutations()).slice(-3);
    expect(last.map((mutation) => mutation.table).sort()).toEqual([
      "dishes",
      "mealDishes",
      "mealDishes",
    ]);
    expect(new Set(last.map((mutation) => mutation.batchId)).size).toBe(1);
  });
});

describe("deterministic identifiers", () => {
  it("plans a dish once per meal, under the identifier of its natural key", async () => {
    const dish = await newDish();
    await store.meals.addDishes(MONDAY_DINNER, [dish, dish]);
    await store.meals.addDishes(MONDAY_DINNER, [dish]);

    const rows = await db.mealDishes.toArray();
    expect(rows.map((row) => row.id)).toEqual([
      mealDishId(TODAY, "dinner", dish),
    ]);
    expect(
      (await mutations()).filter((m) => m.table === "mealDishes"),
    ).toHaveLength(1);
  });

  it("restores a dish taken out of a meal instead of creating it again", async () => {
    const dish = await newDish();
    await store.meals.addDishes(MONDAY_DINNER, [dish]);
    await store.meals.removeDish(MONDAY_DINNER, dish);
    await store.meals.addDishes(MONDAY_DINNER, [dish]);

    expect(await db.mealDishes.toArray()).toMatchObject([
      { id: mealDishId(TODAY, "dinner", dish), deletedAt: null },
    ]);
    expect(
      (await mutations())
        .filter((m) => m.table === "mealDishes")
        .map((m) => [m.type, m.fields]),
    ).toEqual([
      ["create", { date: TODAY, slot: "dinner", dishId: dish }],
      ["delete", {}],
      ["update", { deletedAt: null }],
    ]);
  });

  it("links a dish and a category under the identifier of the pair", async () => {
    const [quick, cold] = INITIAL_CATEGORIES;
    const dish = await store.dishes.save({
      name: "Dahl",
      categoryIds: [quick.id, quick.id],
      ingredients: [],
    });
    const save = (categoryIds: string[]) =>
      store.dishes.save({
        id: dish,
        name: "Dahl",
        categoryIds,
        ingredients: [],
      });
    await save([cold.id]);
    await save([quick.id, cold.id]);

    const links = await db.dishCategories.toArray();
    expect(links.map((link) => link.id).sort()).toEqual(
      [dishCategoryId(dish, quick.id), dishCategoryId(dish, cold.id)].sort(),
    );
    expect(links.every((link) => link.deletedAt === null)).toBe(true);
    expect(
      (await mutations())
        .filter((m) => m.rowId === dishCategoryId(dish, quick.id))
        .map((m) => m.type),
    ).toEqual(["create", "delete", "update"]);
  });

  it("keeps the state of a planned article under the identifier of its occurrence", async () => {
    const data = buildDemoData(TODAY);
    await seedLocalDb(db, data);
    const mealDish = data.mealDishes.find((row) => row.date === TODAY)!;
    // An occurrence the demo data says nothing about.
    const ingredient = data.dishIngredients.find(
      (line) =>
        line.dishId === mealDish.dishId &&
        !data.shoppingItems.some((item) => item.dishIngredientId === line.id),
    )!;
    const id = plannedShoppingItemId(mealDish.id, ingredient.id);
    const source: ShoppingLineSource = {
      kind: "planned",
      itemId: id,
      mealDishId: mealDish.id,
      dishIngredientId: ingredient.id,
      dishId: mealDish.dishId,
      dishName: "",
      date: mealDish.date,
      slot: mealDish.slot,
      checked: false,
      notUrgent: false,
    };
    expect(await db.shoppingItems.get(id)).toBeUndefined();

    // Unchecking an article nobody touched leaves nothing to remember.
    await store.shopping.setChecked({ sources: [source] }, false);
    expect(await countPendingMutations(db)).toBe(0);

    await store.shopping.setChecked({ sources: [source] }, true);
    await store.shopping.setChecked({ sources: [source] }, true);
    await store.shopping.moveToStore({ sources: [source] }, null);

    expect(await db.shoppingItems.get(id)).toMatchObject({
      kind: "planned",
      label: null,
      mealDishId: mealDish.id,
      dishIngredientId: ingredient.id,
      checked: true,
      checkedAt: NOW,
      storeOverridden: true,
      storeId: null,
    });
    expect((await mutations()).map((m) => [m.type, m.fields])).toEqual([
      ["create", expect.objectContaining({ checked: true, checkedAt: NOW })],
      ["update", { storeOverridden: true }],
    ]);
  });
});

describe("saving a dish", () => {
  const input = {
    name: "Tarte aux pommes",
    categoryIds: [INITIAL_CATEGORIES[1].id],
    ingredients: [
      { label: "Pâte brisée", defaultStoreId: null },
      { label: "Pommes", defaultStoreId: null },
      { label: "Sucre", defaultStoreId: null },
    ],
  };

  async function savedLines() {
    return (await db.dishIngredients.toArray())
      .filter((line) => line.deletedAt === null)
      .sort((a, b) => a.position - b.position);
  }

  it("creates the dish, its links and its lines in one gesture", async () => {
    const id = await store.dishes.save(input);

    expect((await db.dishes.get(id))?.name).toBe("Tarte aux pommes");
    expect((await savedLines()).map((l) => [l.label, l.position])).toEqual([
      ["Pâte brisée", 1],
      ["Pommes", 2],
      ["Sucre", 3],
    ]);
    const queued = await mutations();
    expect(queued.map((m) => m.table)).toEqual([
      "dishes",
      "dishCategories",
      "dishIngredients",
      "dishIngredients",
      "dishIngredients",
    ]);
    expect(queued.every((m) => m.type === "create")).toBe(true);
    expect(await countPendingChanges(db)).toBe(1);
  });

  it("refuses a line that does not belong to the dish", async () => {
    const tart = await store.dishes.save(input);
    const dahl = await store.dishes.save({
      name: "Dahl",
      categoryIds: [],
      ingredients: [{ label: "Lentilles corail", defaultStoreId: null }],
    });
    const [lentils] = await db.dishIngredients
      .where("dishId")
      .equals(dahl)
      .toArray();
    const before = await countPendingMutations(db);

    await expect(
      store.dishes.save({ ...input, id: tart, ingredients: [lentils] }),
    ).rejects.toBeInstanceOf(RowNotFoundError);
    expect(await countPendingMutations(db)).toBe(before);
    expect((await db.dishIngredients.get(lentils.id))?.dishId).toBe(dahl);
  });

  it("queues nothing when the form is saved unchanged", async () => {
    const id = await store.dishes.save(input);
    const lines = await savedLines();
    await acknowledgeMutations(
      db,
      (await mutations()).map((m) => m.id),
    );

    await store.dishes.save({ ...input, id, ingredients: lines });
    expect(await countPendingMutations(db)).toBe(0);
  });

  it("queues one mutation per line added, changed, moved or removed", async () => {
    const id = await store.dishes.save(input);
    const [pastry, apples, sugar] = await savedLines();
    await acknowledgeMutations(
      db,
      (await mutations()).map((m) => m.id),
    );

    await store.dishes.save({
      ...input,
      id,
      ingredients: [
        // Sugar dragged above the apples, which are renamed; the pastry is
        // removed and a line is added.
        sugar,
        { ...apples, label: "Pommes reinettes" },
        { label: "Cannelle", defaultStoreId: null },
      ],
    });

    expect((await savedLines()).map((line) => line.label)).toEqual([
      "Sucre",
      "Pommes reinettes",
      "Cannelle",
    ]);
    const queued = await mutations();
    expect(
      queued.map((m) => [m.type, m.rowId === pastry.id, m.fields]),
    ).toEqual([
      ["delete", true, {}],
      // Sugar keeps its position: the renamed line moves behind it instead.
      ["update", false, { label: "Pommes reinettes", position: 4 }],
      [
        "create",
        false,
        { dishId: id, label: "Cannelle", defaultStoreId: null, position: 5 },
      ],
    ]);
    expect(queued.some((m) => m.rowId === sugar.id)).toBe(false);
    expect(await countPendingChanges(db)).toBe(1);
  });
});

describe("changing some fields of a dish (a cell of the table)", () => {
  const [rapide, froid] = INITIAL_CATEGORIES.map(({ id }) => id);

  async function tart() {
    const id = await store.dishes.save({
      name: "Tarte aux pommes",
      categoryIds: [rapide!],
      ingredients: [{ label: "Pommes", defaultStoreId: null }],
    });
    await acknowledgeMutations(
      db,
      (await mutations()).map((mutation) => mutation.id),
    );
    return id;
  }

  it("writes the field changed alone, in one mutation", async () => {
    const id = await tart();

    expect(await store.dishes.change(id, { name: " Tarte fine " })).toBe(true);

    expect((await db.dishes.get(id))?.name).toBe("Tarte fine");
    const queued = await mutations();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({
      table: "dishes",
      rowId: id,
      type: "update",
      fields: { name: "Tarte fine" },
    });
  });

  it("writes the link and the course alone", async () => {
    const id = await tart();

    await store.dishes.change(id, {
      recipeUrl: "https://cuisine.example.test/tarte",
    });
    await store.dishes.change(id, { course: "dessert" });
    await store.dishes.change(id, { recipeUrl: null });

    expect(
      (await mutations()).map(({ table, fields }) => [table, fields]),
    ).toEqual([
      ["dishes", { recipeUrl: "https://cuisine.example.test/tarte" }],
      ["dishes", { course: "dessert" }],
      ["dishes", { recipeUrl: null }],
    ]);
  });

  it("writes nothing for a value equal to the one stored", async () => {
    const id = await tart();

    expect(
      await store.dishes.change(id, {
        name: "Tarte aux pommes",
        course: "main",
        recipeUrl: null,
        addCategoryIds: [rapide!],
        removeCategoryIds: [froid!],
      }),
    ).toBe(false);

    expect(await mutations()).toEqual([]);
  });

  it("adds and takes off the categories given, and leaves the others", async () => {
    const id = await tart();
    const normal = await store.categories.create({ label: "Normal" });
    // Put on the dish meanwhile, by the other device: not to be taken off.
    await store.dishes.change(id, { addCategoryIds: [normal] });
    await acknowledgeMutations(
      db,
      (await mutations()).map((mutation) => mutation.id),
    );

    await store.dishes.change(id, {
      addCategoryIds: [froid!],
      removeCategoryIds: [rapide!],
    });

    const live = (await db.dishCategories.where("dishId").equals(id).toArray())
      .filter((link) => link.deletedAt === null)
      .map((link) => link.categoryId)
      .sort();
    expect(live).toEqual([froid!, normal].sort());
    expect(
      (await mutations()).map(({ table, type, rowId }) => [table, type, rowId]),
    ).toEqual([
      ["dishCategories", "create", dishCategoryId(id, froid!)],
      ["dishCategories", "delete", dishCategoryId(id, rapide!)],
    ]);
    // One gesture.
    expect(await countPendingChanges(db)).toBe(1);

    // A link taken off earlier is restored, not created again.
    await store.dishes.change(id, { addCategoryIds: [rapide!] });
    expect((await mutations()).at(-1)).toMatchObject({
      table: "dishCategories",
      type: "update",
      rowId: dishCategoryId(id, rapide!),
      fields: { deletedAt: null },
    });
  });

  it("never writes the ingredients", async () => {
    const id = await tart();

    await store.dishes.change(id, { name: "Tarte fine", course: "dessert" });

    expect((await mutations()).some((m) => m.table === "dishIngredients")).toBe(
      false,
    );
  });

  it("refuses a dish deleted meanwhile, and writes nothing", async () => {
    const id = await tart();
    await store.dishes.remove(id, { today: TODAY });
    const before = await mutations();

    await expect(store.dishes.change(id, { name: "Tarte" })).rejects.toThrow(
      RowNotFoundError,
    );
    expect(await mutations()).toEqual(before);
  });

  it("refuses an empty name, and writes nothing", async () => {
    const id = await tart();

    await expect(store.dishes.change(id, { name: "  " })).rejects.toThrow(
      ZodError,
    );
    expect(await mutations()).toEqual([]);
    expect((await db.dishes.get(id))?.name).toBe("Tarte aux pommes");
  });
});

describe("categories", () => {
  it("gives a new category the least used hue, without pictogram", async () => {
    await addInitialCategories(db);
    const veggie = await store.categories.create({ label: "Végé" });
    const guests = await store.categories.create({ label: "Invités" });

    // The initial categories leave sage, then sand.
    expect(await db.categories.get(veggie)).toMatchObject({
      color: "sage",
      icon: null,
    });
    expect(await db.categories.get(guests)).toMatchObject({
      color: "sand",
      icon: null,
    });
  });

  it("keeps the hue and pictogram chosen, and changes them alone", async () => {
    const id = await store.categories.create({
      label: "Fêtes",
      color: "plum",
      icon: "star",
    });
    await store.categories.update(id, { color: "honey", icon: null });

    expect(await db.categories.get(id)).toMatchObject({
      label: "Fêtes",
      color: "honey",
      icon: null,
    });
    expect((await mutations()).map((mutation) => mutation.fields)).toEqual([
      { label: "Fêtes", color: "plum", icon: "star" },
      { color: "honey", icon: null },
    ]);
  });
});

describe("free text entries of the meals", () => {
  const meal = { date: "2026-12-24", slot: "dinner" } as const;

  it("adds, corrects, takes out and puts back an entry, one mutation each", async () => {
    const id = await store.meals.addNote(meal, "  Restaurant ");
    await store.meals.renameNote(id, "Chez les parents");
    await store.meals.removeNote(id);
    await store.meals.restoreNote(id);

    expect(await db.mealNotes.get(id)).toMatchObject({
      ...meal,
      label: "Chez les parents",
      deletedAt: null,
    });
    expect(
      (await mutations()).map(({ table, type, fields }) => [
        table,
        type,
        fields,
      ]),
    ).toEqual([
      ["mealNotes", "create", { ...meal, label: "Restaurant" }],
      ["mealNotes", "update", { label: "Chez les parents" }],
      ["mealNotes", "delete", {}],
      ["mealNotes", "update", { deletedAt: null }],
    ]);
  });

  it("puts a deleted article back as it was, by an ordinary write", async () => {
    const id = await store.shopping.addItem({ label: "Piles", storeId: null });
    await store.shopping.setChecked(
      {
        sources: [
          { kind: "manual", itemId: id, checked: false, notUrgent: false },
        ],
      },
      true,
    );
    await store.shopping.removeItem(id);
    await store.shopping.restoreItem(id);

    expect(await db.shoppingItems.get(id)).toMatchObject({
      label: "Piles",
      storeId: null,
      checked: true,
      deletedAt: null,
    });
    expect(
      (await mutations())
        .filter((mutation) => mutation.rowId === id)
        .slice(-2)
        .map(({ type, fields }) => [type, fields]),
    ).toEqual([
      ["delete", {}],
      ["update", { deletedAt: null }],
    ]);
  });

  it("keeps two entries of the same text apart, and refuses an empty one", async () => {
    const first = await store.meals.addNote(meal, "Restes");
    const second = await store.meals.addNote(meal, "Restes");

    expect(first).not.toBe(second);
    await expect(store.meals.addNote(meal, "  ")).rejects.toThrow();
    expect(await db.mealNotes.count()).toBe(2);
  });
});

describe("the note of a meal (ticket #179)", () => {
  const meal = { date: "2026-12-24", slot: "dinner" } as const;
  const gestures = async () =>
    (await mutations()).map(({ table, type, fields }) => [table, type, fields]);

  it("is written, corrected, taken out and put back, one mutation each", async () => {
    const id = await store.meals.addRemark(meal, "  6 personnes ");
    expect(id).toBe(mealRemarkId(meal.date, meal.slot));
    await store.meals.changeRemark(id, "8 personnes");
    await store.meals.removeRemark(id);
    await store.meals.restoreRemark(id);

    expect(await db.mealRemarks.get(id)).toMatchObject({
      ...meal,
      label: "8 personnes",
      deletedAt: null,
    });
    expect(await gestures()).toEqual([
      ["mealRemarks", "create", { ...meal, label: "6 personnes" }],
      ["mealRemarks", "update", { label: "8 personnes" }],
      ["mealRemarks", "delete", {}],
      ["mealRemarks", "update", { deletedAt: null }],
    ]);
  });

  it("taken out then written again, is the same row, without its old mention", async () => {
    const id = await store.meals.addRemark(meal, "6 personnes");
    await db.mealRemarks.update(id, {
      conflictKind: "delete",
      conflictBy: newId(),
      conflictAt: NOW,
    });
    await store.meals.removeRemark(id);

    expect(await store.meals.addRemark(meal, "8 personnes")).toBe(id);
    expect(await db.mealRemarks.count()).toBe(1);
    expect(await db.mealRemarks.get(id)).toMatchObject({
      label: "8 personnes",
      deletedAt: null,
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });
  });

  it("taken out on another device while it is corrected here, comes back", async () => {
    const id = await store.meals.addRemark(meal, "6 personnes");
    await store.meals.removeRemark(id);
    await store.meals.changeRemark(id, "6 personnes");
    expect(await db.mealRemarks.get(id)).toMatchObject({ deletedAt: null });
  });

  it("goes in the note the meal has received meanwhile, never in a second one", async () => {
    // Under the second identifier of the meal, as after a move (#180).
    const id = mealRemarkId(meal.date, meal.slot, 1);
    await db.mealRemarks.add({
      ...newRowDefaults(),
      id,
      ...meal,
      label: "6 personnes",
    });
    expect(await store.meals.addRemark(meal, "8 personnes")).toBe(id);
    expect(await db.mealRemarks.toArray()).toMatchObject([
      { id, label: "8 personnes" },
    ]);
  });

  it.each([null, NOW])(
    "never writes in a note that went to another meal (deleted there: %s)",
    async (deletedAt) => {
      const moved = {
        ...newRowDefaults(),
        id: mealRemarkId(meal.date, meal.slot),
        date: "2026-12-26",
        slot: "lunch" as const,
        label: "6 personnes",
        deletedAt,
      };
      await db.mealRemarks.add(moved);

      const id = await store.meals.addRemark(meal, "8 personnes");
      expect(id).toBe(mealRemarkId(meal.date, meal.slot, 1));
      expect(await db.mealRemarks.get(moved.id)).toEqual(moved);
      // Taken out and written again: its own row, not a third one.
      await store.meals.removeRemark(id);
      expect(await store.meals.addRemark(meal, "10 personnes")).toBe(id);
    },
  );

  it("is a text of 1 to 120 characters", async () => {
    await expect(store.meals.addRemark(meal, "  ")).rejects.toThrow(ZodError);
    await expect(store.meals.addRemark(meal, "a".repeat(121))).rejects.toThrow(
      ZodError,
    );
    expect(await db.mealRemarks.count()).toBe(0);
  });
});

describe("stores", () => {
  it("adds a store after the last one and moves it by writing one row", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const supermarket = await store.stores.create({ label: "Supermarché" });
    const bakery = await store.stores.create({ label: "Boulangerie" });
    const before = await countPendingMutations(db);

    await store.stores.move(bakery, 1);

    const ordered = await db.stores.toArray();
    ordered.sort((a, b) => a.position - b.position);
    expect(ordered.map((row) => row.id)).toEqual([market, bakery, supermarket]);
    expect(await countPendingMutations(db)).toBe(before + 1);
  });
});

describe("shopping list", () => {
  it("checks every article of a line, with the time of the gesture", async () => {
    const salt = await store.shopping.addItem({ label: "Sel", storeId: null });
    const pepper = await store.shopping.addItem({
      label: "Poivre",
      storeId: null,
    });
    const sources: ShoppingLineSource[] = [
      { kind: "manual", itemId: salt, checked: false, notUrgent: false },
      { kind: "manual", itemId: pepper, checked: false, notUrgent: false },
    ];

    await store.shopping.setChecked({ sources }, true);

    expect(await db.shoppingItems.toArray()).toMatchObject([
      { checked: true, checkedAt: NOW },
      { checked: true, checkedAt: NOW },
    ]);
    // Checking again is not a new gesture on the server.
    await store.shopping.setChecked({ sources }, true);
    expect(await countPendingMutations(db)).toBe(4);
  });

  describe("an imported list (ticket #136)", () => {
    it("adds every article to the store, to buy, in the order given", async () => {
      const bakery = await store.stores.create({ label: "Boulangerie" });
      const before = await countPendingMutations(db);

      const ids = await store.shopping.addItems(
        ["Baguette", "Croissants", "Pain de mie"],
        bakery,
      );

      expect(
        await Promise.all(ids.map((id) => db.shoppingItems.get(id))),
      ).toMatchObject([
        { kind: "manual", label: "Baguette", storeId: bakery, checked: false },
        { kind: "manual", label: "Croissants", storeId: bakery },
        { kind: "manual", label: "Pain de mie", storeId: bakery },
      ]);
      expect(await countPendingMutations(db)).toBe(before + 3);
    });

    it("adds none when one cannot be added", async () => {
      await expect(
        store.shopping.addItems(["Baguette", "  ", "Croissants"], null),
      ).rejects.toBeInstanceOf(ZodError);

      expect(await db.shoppingItems.count()).toBe(0);
      expect(await countPendingMutations(db)).toBe(0);
    });

    it("adds none on a locked device", async () => {
      await markSignedOut(db, { revocationPending: false });

      await expect(
        store.shopping.addItems(["Baguette"], null),
      ).rejects.toBeInstanceOf(DeviceLockedError);
      expect(await db.shoppingItems.count()).toBe(0);
    });

    it("takes back exactly these articles, by ordinary deletions", async () => {
      const salt = await store.shopping.addItem({
        label: "Sel",
        storeId: null,
      });
      const ids = await store.shopping.addItems(["Sel", "Poivre"], null);

      await store.shopping.removeItems(ids);

      expect(await db.shoppingItems.get(salt)).toMatchObject({
        deletedAt: null,
      });
      for (const id of ids) {
        expect(await db.shoppingItems.get(id)).toMatchObject({
          deletedAt: NOW,
        });
      }
      expect(
        (await mutations())
          .filter((mutation) => ids.includes(mutation.rowId))
          .map(({ type }) => type),
      ).toEqual(["create", "create", "delete", "delete"]);
    });
  });

  it("moves a manual article to another store", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const salt = await store.shopping.addItem({ label: "Sel", storeId: null });
    await store.shopping.moveToStore(
      {
        sources: [
          { kind: "manual", itemId: salt, checked: false, notUrgent: false },
        ],
      },
      market,
    );
    expect(await db.shoppingItems.get(salt)).toMatchObject({
      storeId: market,
      storeOverridden: false,
    });
  });
  describe("a dish without ingredient", () => {
    async function planLasagna() {
      const dish = await store.dishes.save({
        name: "Lasagnes",
        categoryIds: [],
        ingredients: [],
      });
      await store.meals.addDishes(MONDAY_DINNER, [dish]);
      const planned = mealDishId(MONDAY_DINNER.date, MONDAY_DINNER.slot, dish);
      const source: ShoppingLineSource = {
        kind: "dish",
        itemId: shoppingDishId(planned),
        mealDishId: planned,
        dishId: dish,
        dishName: "Lasagnes",
        date: MONDAY_DINNER.date,
        slot: MONDAY_DINNER.slot,
        checked: false,
        notUrgent: false,
      };
      return { planned, source };
    }

    it("writes nothing when the dish is planned, nor when an untouched line is unchecked", async () => {
      const { source } = await planLasagna();
      await store.shopping.setChecked({ sources: [source] }, false);
      await store.shopping.moveToStore({ sources: [source] }, null);
      expect(await db.shoppingDishes.count()).toBe(0);
    });

    it("keeps its checked state, with the time of the gesture, on the occurrence", async () => {
      const { planned, source } = await planLasagna();
      const before = await countPendingMutations(db);

      await store.shopping.setChecked({ sources: [source] }, true);

      const row = await db.shoppingDishes.get(shoppingDishId(planned));
      expect(row).toMatchObject({
        mealDishId: planned,
        storeId: null,
        checked: true,
        checkedAt: NOW,
      });
      expect(ROW_SCHEMAS.shoppingDishes.parse(row)).toEqual(row);
      // Checking again is not a new gesture on the server.
      await store.shopping.setChecked({ sources: [source] }, true);
      expect(await countPendingMutations(db)).toBe(before + 1);

      await store.shopping.setChecked({ sources: [source] }, false);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ checked: false, checkedAt: NOW });
    });

    it("moves to a store and back to none", async () => {
      const { planned, source } = await planLasagna();
      const market = await store.stores.create({ label: "Marché" });

      await store.shopping.moveToStore({ sources: [source] }, market);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: market, checked: false, checkedAt: null });
      await store.shopping.moveToStore({ sources: [source] }, null);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: null, storeOverridden: false });
    });

    it("tells « Sans magasin » chosen by hand from the default store, its usual one", async () => {
      const { planned, source } = await planLasagna();
      const market = await store.stores.create({ label: "Marché" });
      await store.stores.setDefault(market);

      // Already where it goes: nothing to remember.
      await store.shopping.moveToStore({ sources: [source] }, market);
      expect(await db.shoppingDishes.count()).toBe(0);

      await store.shopping.moveToStore({ sources: [source] }, null);
      const row = await db.shoppingDishes.get(shoppingDishId(planned));
      expect(row).toMatchObject({ storeId: null, storeOverridden: true });
      expect(ROW_SCHEMAS.shoppingDishes.parse(row)).toEqual(row);

      // Back to the default store: it follows that store again.
      await store.shopping.moveToStore({ sources: [source] }, market);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: null, storeOverridden: false });

      // A deleted default store is none: « Sans magasin » is the usual one.
      await store.stores.remove(market);
      await store.shopping.moveToStore({ sources: [source] }, null);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: null, storeOverridden: false });
    });

    it("has a store of its own, chosen, kept when left out and taken off (ticket #124)", async () => {
      const market = await store.stores.create({ label: "Marché" });
      const id = await store.dishes.save({
        name: "Pizza",
        defaultStoreId: market,
        categoryIds: [],
        ingredients: [],
      });
      expect(await db.dishes.get(id)).toMatchObject({ defaultStoreId: market });

      // Saved without it (a form that does not show it): kept, not written.
      const before = await countPendingMutations(db);
      await store.dishes.save({
        id,
        name: "Pizza",
        categoryIds: [],
        ingredients: [],
      });
      expect(await db.dishes.get(id)).toMatchObject({ defaultStoreId: market });
      expect(await countPendingMutations(db)).toBe(before);

      // Ingredients do not take it away.
      await store.dishes.save({
        id,
        name: "Pizza",
        categoryIds: [],
        ingredients: [{ label: "Pâte", defaultStoreId: null }],
      });
      expect(await db.dishes.get(id)).toMatchObject({ defaultStoreId: market });

      await store.dishes.save({
        id,
        name: "Pizza",
        defaultStoreId: null,
        categoryIds: [],
        ingredients: [],
      });
      expect(await db.dishes.get(id)).toMatchObject({ defaultStoreId: null });
    });

    it("comes back to the store of the dish, its usual one, before the default store", async () => {
      const { planned, source } = await planLasagna();
      const market = await store.stores.create({ label: "Marché" });
      const baker = await store.stores.create({ label: "Boulangerie" });
      await store.stores.setDefault(market);
      await store.dishes.save({
        id: source.dishId,
        name: "Lasagnes",
        defaultStoreId: baker,
        categoryIds: [],
        ingredients: [],
      });

      // Already where it goes: nothing to remember.
      await store.shopping.moveToStore({ sources: [source] }, baker);
      expect(await db.shoppingDishes.count()).toBe(0);
      // The default store is no longer its usual one.
      await store.shopping.moveToStore({ sources: [source] }, market);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: market, storeOverridden: true });
      await store.shopping.moveToStore({ sources: [source] }, baker);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: null, storeOverridden: false });

      // Its store deleted: the default store is the usual one again.
      await store.stores.remove(baker);
      await store.shopping.moveToStore({ sources: [source] }, market);
      expect(
        await db.shoppingDishes.get(shoppingDishId(planned)),
      ).toMatchObject({ storeId: null, storeOverridden: false });
    });
  });
});

describe("the default store (ticket #101)", () => {
  const settingsId = householdSettingsId();

  it("is chosen, changed and taken back in the one row of the settings", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const grocer = await store.stores.create({ label: "Primeur" });
    const before = await countPendingMutations(db);

    // Taking back a choice never made writes nothing.
    await store.stores.setDefault(null);
    expect(await db.householdSettings.count()).toBe(0);

    await store.stores.setDefault(market);
    const row = await db.householdSettings.get(settingsId);
    expect(row).toMatchObject({
      defaultStoreId: market,
      defaultStoreChosenAt: NOW,
      planLength: null,
      planLengthChosenAt: null,
    });
    expect(ROW_SCHEMAS.householdSettings.parse(row)).toEqual(row);

    await store.stores.setDefault(market);
    await store.stores.setDefault(grocer);
    await store.stores.setDefault(null);
    expect(await db.householdSettings.toArray()).toEqual([
      expect.objectContaining({ id: settingsId, defaultStoreId: null }),
    ]);
    const queued = (await mutations()).slice(before);
    expect(queued.map((m) => [m.type, m.fields.defaultStoreId])).toEqual([
      ["create", market],
      ["update", grocer],
      ["update", null],
    ]);
  });
});

describe("the length of the planned period (ticket #127)", () => {
  const settingsId = householdSettingsId();

  it("is chosen and changed in the one row of the settings, with the time of each gesture", async () => {
    const before = await countPendingMutations(db);
    // Seven without a choice: choosing it writes nothing.
    await store.settings.setPlanLength(7);
    expect(await db.householdSettings.count()).toBe(0);

    await store.settings.setPlanLength(14);
    const row = await db.householdSettings.get(settingsId);
    expect(row).toMatchObject({
      defaultStoreId: null,
      defaultStoreChosenAt: null,
      planLength: 14,
      planLengthChosenAt: NOW,
    });
    expect(ROW_SCHEMAS.householdSettings.parse(row)).toEqual(row);

    await store.settings.setPlanLength(14);
    const later = "2026-12-21T08:00:00.000Z";
    await createLocalStore(db, {
      now: () => new Date(later),
    }).settings.setPlanLength(7);
    const queued = (await mutations()).slice(before);
    expect(queued.map((m) => [m.type, m.fields])).toEqual([
      [
        "create",
        {
          defaultStoreId: null,
          defaultStoreChosenAt: null,
          planLength: 14,
          planLengthChosenAt: NOW,
        },
      ],
      ["update", { planLength: 7, planLengthChosenAt: later }],
    ]);
  });

  it("writes 14 when chosen over the 15 days offered before, though they read as 14 (ticket #152)", async () => {
    await db.householdSettings.add({
      ...newRowDefaults(),
      id: settingsId,
      defaultStoreId: null,
      defaultStoreChosenAt: null,
      planLength: 15,
      planLengthChosenAt: "2026-12-18T09:00:00.000Z",
    });
    const before = await countPendingMutations(db);

    await store.settings.setPlanLength(14);
    expect(await db.householdSettings.get(settingsId)).toMatchObject({
      planLength: 14,
      planLengthChosenAt: NOW,
    });
    const queued = (await mutations()).slice(before);
    expect(queued.map((m) => [m.type, m.fields])).toEqual([
      ["update", { planLength: 14, planLengthChosenAt: NOW }],
    ]);
  });

  it("is not touched by the choice of the default store, nor the other way round", async () => {
    const market = await store.stores.create({ label: "Marché" });
    await store.settings.setPlanLength(10);
    const later = createLocalStore(db, {
      now: () => new Date("2026-12-21T08:00:00.000Z"),
    });
    await later.stores.setDefault(market);
    await later.settings.setPlanLength(14);

    expect(await db.householdSettings.get(settingsId)).toMatchObject({
      defaultStoreId: market,
      planLength: 14,
    });
    const updates = (await mutations()).filter(
      (m) => m.table === "householdSettings" && m.type === "update",
    );
    expect(updates.map((m) => Object.keys(m.fields).sort())).toEqual([
      ["defaultStoreChosenAt", "defaultStoreId"],
      ["planLength", "planLengthChosenAt"],
    ]);
  });
});

describe("queue of mutations", () => {
  it("keeps the order of the gestures", async () => {
    const first = await store.categories.create({ label: "Un" });
    const second = await store.categories.create({ label: "Deux" });
    await store.categories.rename(first, "Premier");

    const queued = await mutations();
    expect(queued.map((m) => m.rowId)).toEqual([first, second, first]);
    const sequence = queued.map((m) => m.seq);
    expect(sequence).toEqual([...sequence].sort((a, b) => a - b));
    expect(new Set(queued.map((m) => m.id)).size).toBe(3);
    expect((await listPendingMutations(db, 2)).map((m) => m.seq)).toEqual(
      sequence.slice(0, 2),
    );
  });

  it("counts pending changes by gesture and forgets acknowledged mutations", async () => {
    const dish = await store.dishes.save({
      name: "Dahl",
      categoryIds: [],
      ingredients: [{ label: "Lentilles corail", defaultStoreId: null }],
    });
    await store.categories.create({ label: "Végétarien" });

    expect(await countPendingMutations(db)).toBe(3);
    expect(await countPendingChanges(db)).toBe(2);
    expect((await listPendingRowIds(db)).has(dish)).toBe(true);

    const queued = await mutations();
    await acknowledgeMutations(
      db,
      queued.slice(0, 2).map((m) => m.id),
    );

    expect(await countPendingChanges(db)).toBe(1);
    expect((await listPendingRowIds(db)).has(dish)).toBe(false);
    // The rows stay: only the queue is emptied.
    expect(await db.dishes.get(dish)).toBeDefined();
  });
});

describe("the order and « pas urgent » of the list (ticket #138)", () => {
  let clock = "2026-12-21T09:00:00.000Z";
  let timed: LocalStore;
  const at = (time: string) => `2026-12-21T${time}:00.000Z`;

  beforeEach(() => {
    clock = at("09:00");
    timed = createLocalStore(db, { now: () => new Date(clock) });
  });

  async function list() {
    return selectShoppingList(await readSnapshot(db), TODAY);
  }
  async function labelsOf(storeId: string | null) {
    return (await list()).lines
      .filter((line) => line.storeId === storeId)
      .map((line) => line.label);
  }
  async function lineOf(label: string) {
    return (await list()).lines.find(
      (line) => line.labelKey === normalizeLabel(label),
    )!;
  }
  async function add(storeId: string | null, ...labels: string[]) {
    for (const label of labels) {
      await timed.shopping.addItem({ label, storeId });
    }
  }
  const placesOf = async (storeId: string | null) =>
    Object.fromEntries(
      (await db.shoppingPlaces.toArray())
        .filter((place) => place.storeId === storeId)
        .map((place) => [place.labelKey, place.position]),
    );

  describe("« pas urgent »", () => {
    it("marks the articles of the line still to buy, for this list", async () => {
      await add(null, "Moutarde", "moutarde");
      const line = await lineOf("Moutarde");
      await timed.shopping.setChecked({ sources: [line.sources[1]] }, true);

      clock = at("09:05");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);

      const items = await db.shoppingItems.toArray();
      expect(items.map((item) => [item.notUrgent, item.notUrgentAt])).toEqual([
        [true, at("09:05")],
        // Taken: nothing to wait for.
        [null, null],
      ]);
      expect(await lineOf("Moutarde")).toMatchObject({ notUrgent: true });
    });

    it("creates the state of a planned article, like a check", async () => {
      const dish = await store.dishes.save({
        name: "Plat",
        categoryIds: [],
        ingredients: [{ label: "Câpres", defaultStoreId: null }],
      });
      await store.meals.addDishes(MONDAY_DINNER, [dish]);
      await timed.shopping.setNotUrgent(await lineOf("Câpres"), true);

      const [state] = await db.shoppingItems.toArray();
      expect(state).toMatchObject({
        kind: "planned",
        checked: false,
        checkedAt: null,
        notUrgent: true,
        notUrgentAt: at("09:00"),
      });
      expect(await lineOf("Câpres")).toMatchObject({ notUrgent: true });
    });

    it("« Remettre à acheter » takes the mark off every article that has it", async () => {
      await add(null, "Moutarde");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);
      clock = at("09:10");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), false);
      expect(await db.shoppingItems.toArray()).toMatchObject([
        { notUrgent: false, notUrgentAt: at("09:10") },
      ]);
      expect(await lineOf("Moutarde")).toMatchObject({ notUrgent: false });
      // Again: nothing to write.
      const queued = await countPendingMutations(db);
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), false);
      expect(await countPendingMutations(db)).toBe(queued);
    });

    it("marked again after it fell, sends the mark with its time", async () => {
      await add(null, "Moutarde");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);
      clock = at("09:05");
      await timed.shopping.setChecked(await lineOf("Moutarde"), true);
      clock = at("09:10");
      await timed.shopping.setChecked(await lineOf("Moutarde"), false);
      clock = at("09:15");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);

      const last = (await mutations()).at(-1)!;
      expect(last.fields).toEqual({
        notUrgent: true,
        notUrgentAt: at("09:15"),
      });
      expect(await lineOf("Moutarde")).toMatchObject({ notUrgent: true });
    });

    it("falls when the article is checked then unchecked: it is to buy again", async () => {
      await add(null, "Moutarde");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);
      clock = at("09:05");
      await timed.shopping.setChecked(await lineOf("Moutarde"), true);
      expect(await lineOf("Moutarde")).toMatchObject({
        checked: true,
        notUrgent: false,
      });
      clock = at("09:10");
      await timed.shopping.setChecked(await lineOf("Moutarde"), false);
      expect(await lineOf("Moutarde")).toMatchObject({
        checked: false,
        notUrgent: false,
      });
    });

    it("stays on an article moved to another store", async () => {
      const market = await store.stores.create({ label: "Marché" });
      await add(null, "Moutarde");
      await timed.shopping.setNotUrgent(await lineOf("Moutarde"), true);
      await timed.shopping.moveToStore(await lineOf("Moutarde"), market);
      expect(await lineOf("Moutarde")).toMatchObject({
        storeId: market,
        notUrgent: true,
      });
    });
  });

  describe("the order of a store", () => {
    it("gives a place to every line of a store never arranged, the taken ones included", async () => {
      await add(null, "Ail", "Beurre", "Café");
      await timed.shopping.setChecked(await lineOf("Beurre"), true);
      const queued = await countPendingMutations(db);

      const before = await timed.shopping.placeLines(null, [
        "Café",
        "Ail",
        "Beurre",
      ]);

      expect(await labelsOf(null)).toEqual(["Café", "Ail", "Beurre"]);
      expect(await placesOf(null)).toEqual({ café: 1, ail: 2, beurre: 3 });
      expect([...before]).toEqual([
        ["café", null],
        ["ail", null],
        ["beurre", null],
      ]);
      expect((await countPendingMutations(db)) - queued).toBe(3);
    });

    it("then writes one place for one move", async () => {
      await add(null, "Ail", "Beurre", "Café", "Dattes");
      await timed.shopping.placeLines(null, [
        "Ail",
        "Beurre",
        "Café",
        "Dattes",
      ]);
      const queued = await countPendingMutations(db);

      const before = await timed.shopping.placeLines(null, [
        "Dattes",
        "Ail",
        "Beurre",
        "Café",
      ]);

      expect(await labelsOf(null)).toEqual(["Dattes", "Ail", "Beurre", "Café"]);
      expect([...before]).toEqual([["dattes", 4]]);
      expect((await countPendingMutations(db)) - queued).toBe(1);
    });

    it("places in the same move the lines that came without a place: the order shown is the order written", async () => {
      await add(null, "Café", "Ail");
      await timed.shopping.placeLines(null, ["Café", "Ail"]);
      // An ingredient arrives from Menus: no place, after the placed ones.
      const dish = await store.dishes.save({
        name: "Plat",
        categoryIds: [],
        ingredients: [{ label: "Beurre", defaultStoreId: null }],
      });
      await store.meals.addDishes(MONDAY_DINNER, [dish]);
      expect(await labelsOf(null)).toEqual(["Café", "Ail", "Beurre"]);

      await timed.shopping.placeLines(null, ["Ail", "Café", "Beurre"]);
      expect(await labelsOf(null)).toEqual(["Ail", "Café", "Beurre"]);
      expect(Object.keys(await placesOf(null)).sort()).toEqual([
        "ail",
        "beurre",
        "café",
      ]);
    });

    it("« Annuler » of « Terminé » puts back the places of before, none for the lines that had none", async () => {
      await add(null, "Ail", "Beurre", "Café");
      const first = await timed.shopping.placeLines(null, [
        "Café",
        "Ail",
        "Beurre",
      ]);
      const second = await timed.shopping.placeLines(null, [
        "Beurre",
        "Café",
        "Ail",
      ]);
      // What the ranging of this time changed, as it was first.
      const before = new Map([...second, ...first]);

      clock = at("09:30");
      await timed.shopping.restorePlaces(null, before);

      expect(await labelsOf(null)).toEqual(["Ail", "Beurre", "Café"]);
      expect(await placesOf(null)).toEqual({
        café: null,
        ail: null,
        beurre: null,
      });
    });

    it("« Annuler » keeps a place this ranging did not touch", async () => {
      await add(null, "Ail", "Beurre", "Café");
      await timed.shopping.placeLines(null, ["Ail", "Beurre", "Café"]);
      const before = await timed.shopping.placeLines(null, [
        "Café",
        "Ail",
        "Beurre",
      ]);
      expect([...before.keys()]).toEqual(["café"]);
      // Meanwhile, another device puts « Beurre » first.
      clock = at("09:20");
      await timed.shopping.placeLines(null, ["Beurre", "Café", "Ail"]);

      clock = at("09:30");
      await timed.shopping.restorePlaces(null, before);
      expect(await labelsOf(null)).toEqual(["Beurre", "Ail", "Café"]);
    });

    it("« Revenir à l'ordre d'ajout » is one write, and its « Annuler » one more", async () => {
      await add(null, "Café", "Ail", "Beurre");
      await timed.shopping.placeLines(null, ["Beurre", "Café", "Ail"]);
      let queued = await countPendingMutations(db);

      clock = at("09:10");
      const previous = await timed.shopping.resetOrder(null);
      expect(previous).toBeNull();
      // The order of addition (ticket #158).
      expect(await labelsOf(null)).toEqual(["Café", "Ail", "Beurre"]);
      expect((await countPendingMutations(db)) - queued).toBe(1);

      queued = await countPendingMutations(db);
      clock = at("09:11");
      await timed.shopping.restoreOrder(null, previous);
      expect(await labelsOf(null)).toEqual(["Beurre", "Café", "Ail"]);
      expect((await countPendingMutations(db)) - queued).toBe(1);
    });

    it("arranges again after going back to the order of addition, from the order shown", async () => {
      await add(null, "Café", "Ail", "Beurre");
      await timed.shopping.placeLines(null, ["Café", "Ail", "Beurre"]);
      clock = at("09:10");
      await timed.shopping.resetOrder(null);
      clock = at("09:20");
      const before = await timed.shopping.placeLines(null, [
        "Beurre",
        "Ail",
        "Café",
      ]);
      expect(await labelsOf(null)).toEqual(["Beurre", "Ail", "Café"]);
      // The places of before no longer counted.
      expect([...before.values()]).toEqual([null, null, null]);
    });

    it("sends the place with its time when it is chosen again after going back", async () => {
      await add(null, "Café", "Ail");
      await timed.shopping.placeLines(null, ["Café", "Ail"]);
      clock = at("09:10");
      await timed.shopping.resetOrder(null);
      clock = at("09:20");
      await timed.shopping.placeLines(null, ["Café", "Ail"]);

      const queued = (await mutations()).slice(-2);
      expect(queued.map((mutation) => mutation.fields)).toEqual([
        { position: 1, positionChosenAt: at("09:20") },
        { position: 2, positionChosenAt: at("09:20") },
      ]);
    });

    it("keeps an order of its own per store", async () => {
      const market = await store.stores.create({ label: "Marché" });
      await add(null, "Ail", "Café");
      await add(market, "Ail", "Café");
      await timed.shopping.placeLines(market, ["Café", "Ail"]);
      expect(await labelsOf(market)).toEqual(["Café", "Ail"]);
      expect(await labelsOf(null)).toEqual(["Ail", "Café"]);
    });

    it("finds the order again once the list is emptied and filled again", async () => {
      await add(null, "Café", "Ail");
      await timed.shopping.placeLines(null, ["Café", "Ail"]);
      for (const item of await db.shoppingItems.toArray()) {
        await timed.shopping.removeItem(item.id);
      }
      expect(await labelsOf(null)).toEqual([]);
      await add(null, "ail", "café");
      expect(await labelsOf(null)).toEqual(["café", "ail"]);
    });
  });

  // Ticket #158: an article that arrives takes no place; the order of
  // addition puts it after the placed ones, and after the older ones.
  describe("an article that arrives", () => {
    it("goes at the end of a store never arranged: no place is written", async () => {
      await add(null, "Café", "Ail");
      expect(await db.shoppingPlaces.count()).toBe(0);
      expect(await labelsOf(null)).toEqual(["Café", "Ail"]);
    });

    it("goes after the last place in an arranged store, in the order it came, without a place", async () => {
      await add(null, "Café", "Ail");
      await timed.shopping.placeLines(null, ["Ail", "Café"]);
      await add(null, "Riz", "Beurre");
      expect(await labelsOf(null)).toEqual(["Ail", "Café", "Riz", "Beurre"]);
      expect(await db.shoppingPlaces.count()).toBe(2);
    });

    it("imported into an arranged store, goes after its last place in the order of the text", async () => {
      await add(null, "Café", "Ail");
      await timed.shopping.placeLines(null, ["Café", "Ail"]);
      const queued = await countPendingMutations(db);
      await timed.shopping.addItems(["Riz", "café", "Beurre", "riz"], null);
      // Same label, same line: « café » joins « Café », the two « riz » too.
      expect(
        (await list()).lines.map((line) => [
          line.labelKey,
          line.sources.length,
        ]),
      ).toEqual([
        ["café", 2],
        ["ail", 1],
        ["riz", 2],
        ["beurre", 1],
      ]);
      // Four articles, no place.
      expect((await countPendingMutations(db)) - queued).toBe(4);
      expect(await db.shoppingPlaces.count()).toBe(2);
    });

    it("imported into a store never arranged, keeps the order of the text", async () => {
      await timed.shopping.addItems(["Riz", "Café"], null);
      expect(await db.shoppingPlaces.count()).toBe(0);
      expect(await labelsOf(null)).toEqual(["Riz", "Café"]);
    });

    it("takes its place again when it has one", async () => {
      await add(null, "Café", "Ail", "Beurre");
      await timed.shopping.placeLines(null, ["Café", "Ail", "Beurre"]);
      const ail = (await lineOf("Ail")).sources[0].itemId;
      await timed.shopping.removeItem(ail);
      await add(null, "Ail");
      expect(await labelsOf(null)).toEqual(["Café", "Ail", "Beurre"]);
    });

    it("moved to an arranged store, goes after its last place", async () => {
      const market = await store.stores.create({ label: "Marché" });
      await add(market, "Café", "Ail");
      await timed.shopping.placeLines(market, ["Café", "Ail"]);
      await add(null, "Beurre");
      await timed.shopping.moveToStore(await lineOf("Beurre"), market);
      expect(await labelsOf(market)).toEqual(["Café", "Ail", "Beurre"]);
      expect(await db.shoppingPlaces.count()).toBe(2);
    });

    it("moved to an arranged store, keeps when it was added among the lines without a place", async () => {
      const market = await store.stores.create({ label: "Marché" });
      await add(market, "Café");
      await timed.shopping.placeLines(market, ["Café"]);
      await add(null, "Beurre");
      await add(market, "Riz");
      await timed.shopping.moveToStore(await lineOf("Beurre"), market);
      expect(await labelsOf(market)).toEqual(["Café", "Beurre", "Riz"]);
    });
  });
});

describe("an article of the menu taken out of the list (ticket #159)", () => {
  let clock = "2026-12-21T09:00:00.000Z";
  let timed: LocalStore;
  const at = (time: string) => `2026-12-21T${time}:00.000Z`;
  const TUESDAY_LUNCH = { date: "2026-12-22", slot: "lunch" } as const;

  beforeEach(() => {
    clock = at("09:00");
    timed = createLocalStore(db, { now: () => new Date(clock) });
  });

  async function list() {
    return selectShoppingList(await readSnapshot(db), TODAY);
  }
  async function lineOf(label: string) {
    return (await list()).lines.find(
      (line) => line.labelKey === normalizeLabel(label),
    );
  }
  /** A dish with « Câpres », and a dish without ingredient, both planned. */
  async function planned() {
    const withIngredient = await store.dishes.save({
      name: "Plat aux câpres",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: null }],
    });
    const without = await store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: [],
    });
    await store.meals.addDishes(MONDAY_DINNER, [withIngredient, without]);
    return { withIngredient, without };
  }
  const menu = async () =>
    (await db.mealDishes.toArray()).map((row) => [row.dishId, row.deletedAt]);

  it("marks an ingredient never touched, in one creation, and leaves the menu as it is", async () => {
    const { withIngredient, without } = await planned();
    const before = await menu();
    const queued = await countPendingMutations(db);

    const removed = await timed.shopping.removeLine((await lineOf("Câpres"))!);

    expect(await lineOf("Câpres")).toBeUndefined();
    const [state] = await db.shoppingItems.toArray();
    expect(state).toMatchObject({
      id: plannedShoppingItemId(
        mealDishId(TODAY, "dinner", withIngredient),
        (await db.dishIngredients.toArray())[0].id,
      ),
      kind: "planned",
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: true,
      removedAt: at("09:00"),
    });
    expect(await countPendingMutations(db)).toBe(queued + 1);
    expect((await mutations()).at(-1)).toMatchObject({
      table: "shoppingItems",
      type: "create",
    });
    expect(removed).toEqual({
      marked: [expect.objectContaining({ kind: "planned" })],
      deleted: [],
    });
    // The menu keeps both dishes.
    expect(await menu()).toEqual(before);
    expect(await db.dishes.get(without)).toMatchObject({ deletedAt: null });
  });

  it("marks a dish without ingredient already checked, by a modification", async () => {
    await planned();
    await timed.shopping.setChecked((await lineOf("Gratin"))!, true);
    clock = at("09:05");

    await timed.shopping.removeLine((await lineOf("Gratin"))!);

    expect(await lineOf("Gratin")).toBeUndefined();
    expect(await db.shoppingDishes.toArray()).toMatchObject([
      { checked: true, removed: true, removedAt: at("09:05") },
    ]);
    expect((await mutations()).at(-1)).toMatchObject({
      table: "shoppingDishes",
      type: "update",
      fields: { removed: true, removedAt: at("09:05") },
    });
  });

  it("takes a grouped line out for every source it has now, a taken one and one typed by hand included", async () => {
    const { withIngredient } = await planned();
    await store.meals.addDishes(TUESDAY_LUNCH, [withIngredient]);
    await timed.shopping.addItem({ label: "câpres", storeId: null });
    const line = (await lineOf("Câpres"))!;
    expect(line.sources.map((source) => source.kind)).toEqual([
      "planned",
      "planned",
      "manual",
    ]);
    // One of them already in the basket.
    await timed.shopping.setChecked({ sources: [line.sources[0]] }, true);
    clock = at("09:05");

    const removed = await timed.shopping.removeLine((await lineOf("Câpres"))!);

    expect(await lineOf("Câpres")).toBeUndefined();
    expect(removed.marked).toHaveLength(2);
    expect(removed.deleted).toHaveLength(1);
    const planned_ = (await db.shoppingItems.toArray()).filter(
      (item) => item.kind === "planned",
    );
    expect(planned_.map((item) => [item.removed, item.removedAt])).toEqual([
      [true, at("09:05")],
      [true, at("09:05")],
    ]);
    const manual = (await db.shoppingItems.toArray()).find(
      (item) => item.kind === "manual",
    )!;
    expect(manual.deletedAt).not.toBeNull();
  });

  it("« Annuler » puts back what it took out, as it was, by a later write", async () => {
    const { withIngredient } = await planned();
    await store.meals.addDishes(TUESDAY_LUNCH, [withIngredient]);
    await timed.shopping.addItem({ label: "câpres", storeId: null });
    const line = (await lineOf("Câpres"))!;
    await timed.shopping.setChecked({ sources: [line.sources[0]] }, true);
    const rankBefore = (await lineOf("Câpres"))!.addedRank;
    clock = at("09:05");
    const removed = await timed.shopping.removeLine((await lineOf("Câpres"))!);
    clock = at("09:06");

    await timed.shopping.restoreLine(removed);

    const back = (await lineOf("Câpres"))!;
    expect(back.sources.map((source) => [source.kind, source.checked])).toEqual(
      [
        ["planned", true],
        ["planned", false],
        ["manual", false],
      ],
    );
    expect(back.checked).toBe(false);
    const planned_ = (await db.shoppingItems.toArray()).filter(
      (item) => item.kind === "planned",
    );
    expect(planned_.map((item) => [item.removed, item.removedAt])).toEqual([
      [false, at("09:06")],
      [false, at("09:06")],
    ]);
    // The same place in the list as before (ticket #158): the oldest source.
    expect(back.addedRank).toBe(rankBefore);
  });

  it("« Annuler » brings back no article typed by hand that was already deleted", async () => {
    const id = await timed.shopping.addItem({
      label: "Moutarde",
      storeId: null,
    });
    const shown = (await lineOf("Moutarde"))!;
    // Deleted meanwhile (by the other device, received by a pull).
    await timed.shopping.removeItem(id);

    const removed = await timed.shopping.removeLine(shown);
    await timed.shopping.restoreLine(removed);

    expect(removed.deleted).toEqual([]);
    expect(await lineOf("Moutarde")).toBeUndefined();
  });

  it("counts no more in « N à acheter », the badge, and « N pas urgent »", async () => {
    await planned();
    await timed.shopping.addItem({ label: "Moutarde", storeId: null });
    await timed.shopping.setNotUrgent((await lineOf("Gratin"))!, true);
    expect(await list()).toMatchObject({
      remainingCount: 2,
      notUrgentCount: 1,
    });
    clock = at("09:05");

    await timed.shopping.removeLine((await lineOf("Câpres"))!);
    await timed.shopping.removeLine((await lineOf("Gratin"))!);

    expect(await list()).toMatchObject({
      remainingCount: 1,
      notUrgentCount: 0,
    });
    expect((await list()).lines.map((line) => line.label)).toEqual([
      "Moutarde",
    ]);
  });

  it("comes back to buy when the same dish is planned in another meal, or again in the same one (ticket #180)", async () => {
    const { withIngredient } = await planned();
    await timed.shopping.removeLine((await lineOf("Câpres"))!);

    // Another meal: a new occurrence, to buy.
    await store.meals.addDishes(TUESDAY_LUNCH, [withIngredient]);
    expect((await lineOf("Câpres"))!.sources).toHaveLength(1);
    await store.meals.removeDish(TUESDAY_LUNCH, withIngredient);

    // Taken out of the meal, then back by « Annuler »: as it was.
    await store.meals.removeDish(MONDAY_DINNER, withIngredient);
    await store.meals.restoreDish(MONDAY_DINNER, withIngredient);
    expect(await lineOf("Câpres")).toBeUndefined();

    // Planned again in it: to buy.
    await store.meals.removeDish(MONDAY_DINNER, withIngredient);
    await store.meals.addDishes(MONDAY_DINNER, [withIngredient]);
    const line = (await lineOf("Câpres"))!;
    expect(line.sources).toHaveLength(1);
    expect(line).toMatchObject({ checked: false, notUrgent: false });
  });
});

describe("the regular items (ticket #164)", () => {
  /** The regular items as the screen lists them. */
  const listed = async () =>
    selectRegularItems(await readSnapshot(db)).map((item) => item.label);
  const add = async (label: string, storeId: string | null = null) =>
    (await store.regularItems.create({ label, storeId }))!;

  it("adds each one at the end, with an identifier of its name", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const milk = await add(" Lait ", market);
    await add("Œufs");

    expect(milk).toBe(regularItemId("lait"));
    expect(await db.regularItems.get(milk)).toMatchObject({
      label: "Lait",
      storeId: market,
      position: 1,
      positionChosenAt: NOW,
    });
    expect(await listed()).toEqual(["Lait", "Œufs"]);
  });

  it("refuses a name already there, case and spaces aside, accents counted", async () => {
    await add("Pâte");
    const before = (await mutations()).length;
    expect(
      await store.regularItems.create({ label: " pâte ", storeId: null }),
    ).toBeNull();
    expect(await mutations()).toHaveLength(before);
    expect(await add("Pâté")).not.toBeNull();
  });

  it("brings back a name deleted before: the same row, its new store, at the end, its old conflict over", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const milk = await add("Lait");
    await add("Œufs");
    await db.regularItems.update(milk, {
      conflictKind: "delete",
      conflictBy: milk,
      conflictAt: NOW,
    });
    await store.regularItems.remove(milk);
    expect(await listed()).toEqual(["Œufs"]);

    expect(await add("lait", market)).toBe(milk);
    expect(await listed()).toEqual(["Œufs", "lait"]);
    expect(await db.regularItems.get(milk)).toMatchObject({
      storeId: market,
      deletedAt: null,
      conflictKind: null,
    });
  });

  it("gives another identifier to a name whose own is that of an article renamed since", async () => {
    const milk = await add("Lait");
    expect(
      await store.regularItems.update(milk, { label: "Lait entier" }),
    ).toBe(true);
    const other = await add("Lait");
    expect(other).not.toBe(milk);
    expect(await listed()).toEqual(["Lait entier", "Lait"]);
  });

  it("changes the store alone or the name alone, and refuses the name of another", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const milk = await add("Lait");
    await add("Œufs");
    expect(await store.regularItems.update(milk, { storeId: market })).toBe(
      true,
    );
    expect((await mutations()).at(-1)!.fields).toEqual({ storeId: market });
    expect(await store.regularItems.update(milk, { label: "œufs" })).toBe(
      false,
    );
    // The case of its own name may change.
    expect(await store.regularItems.update(milk, { label: "LAIT" })).toBe(true);
    expect(await listed()).toEqual(["LAIT", "Œufs"]);
  });

  it("lets two articles of one name be changed, renamed or deleted", async () => {
    const yogurts = await add("Yaourts");
    const others = await add("Yaourts nature");
    // Renamed on the other phone while this one had « Yaourts ».
    await db.regularItems.update(others, { label: "Yaourts" });
    const market = await store.stores.create({ label: "Marché" });

    expect(
      await store.regularItems.update(others, {
        label: "Yaourts",
        storeId: market,
      }),
    ).toBe(true);
    expect(
      await store.regularItems.update(others, { label: "Yaourts grecs" }),
    ).toBe(true);
    await db.regularItems.update(others, { label: "Yaourts" });
    await store.regularItems.remove(yogurts);
    expect(await listed()).toEqual(["Yaourts"]);
  });

  it("moves one by writing its place only, with the time of the gesture", async () => {
    const [a] = [await add("A"), await add("B"), await add("C")];
    const before = (await mutations()).length;
    const later = "2026-12-20T18:00:00.000Z";
    store = createLocalStore(db, { now: () => new Date(later) });
    await store.regularItems.move(a, 1);
    expect(await listed()).toEqual(["B", "A", "C"]);
    const written = (await mutations()).slice(before);
    expect(written.map((mutation) => mutation.rowId)).toEqual([a]);
    expect(written[0].fields).toEqual({
      position: 2.5,
      positionChosenAt: later,
    });

    // Beyond the end, and where it already is.
    await store.regularItems.move(a, 9);
    expect(await listed()).toEqual(["B", "C", "A"]);
    const count = (await mutations()).length;
    await store.regularItems.move(a, 2);
    expect(await mutations()).toHaveLength(count);
  });

  it("tells apart two articles at the same place, added on two phones at the same time", async () => {
    const a = await add("A");
    const b = await add("B");
    const c = await add("C");
    await db.regularItems.update(b, { position: 1 });
    const [first, second] = [a, b].sort((x, y) => x.localeCompare(y));
    await store.regularItems.move(c, 1);
    const ids = selectRegularItems(await readSnapshot(db)).map((row) => row.id);
    expect(ids).toEqual([first, c, second]);
  });

  it("puts back one deleted as it was, unless its name was taken meanwhile", async () => {
    const milk = await add("Lait");
    const eggs = await add("Œufs");
    await store.regularItems.remove(milk);
    expect(await store.regularItems.restore(milk)).toBe(true);
    expect(await listed()).toEqual(["Lait", "Œufs"]);

    await store.regularItems.remove(milk);
    await store.regularItems.update(eggs, { label: "Lait" });
    expect(await store.regularItems.restore(milk)).toBe(false);
    expect(await listed()).toEqual(["Lait"]);
  });

  it("puts back one whose other version, still to be sorted, has the same name", async () => {
    const market = await store.stores.create({ label: "Marché" });
    const milk = await add("Lait");
    const row = (await db.regularItems.get(milk))!;
    await db.regularItems.add({
      ...row,
      id: newId(),
      storeId: market,
      conflictOf: milk,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: NOW,
    });
    await store.regularItems.remove(milk);
    expect(await store.regularItems.restore(milk)).toBe(true);
    const items = selectRegularItems(await readSnapshot(db));
    expect(items.map((item) => [item.id, item.copies.length])).toEqual([
      [milk, 1],
    ]);
  });

  it("keeps the articles of a deleted store, « Sans magasin », without writing them", async () => {
    const market = await store.stores.create({ label: "Marché" });
    await add("Lait", market);
    const uses = selectStoreUses(await readSnapshot(db));
    expect(uses.regularItemsByStore).toEqual({ [market]: 1 });

    const before = (await mutations()).length;
    await store.stores.remove(market);
    expect((await mutations()).slice(before).map((m) => m.table)).toEqual([
      "stores",
    ]);
    const [milk] = selectRegularItems(await readSnapshot(db));
    expect(milk).toMatchObject({ label: "Lait", store: null });
  });

  it("lists a copy still to be sorted with its original, and as one of its own once that is deleted", async () => {
    const milk = await add("Lait");
    await add("Œufs");
    const row = (await db.regularItems.get(milk))!;
    const copyId = newId();
    await db.regularItems.add({
      ...row,
      id: copyId,
      label: "Lait entier",
      conflictOf: milk,
      conflictKind: "edit",
      conflictBy: newId(),
      conflictAt: NOW,
    });
    const items = selectRegularItems(await readSnapshot(db));
    expect(items.map((item) => item.label)).toEqual(["Lait", "Œufs"]);
    expect(items[0].copies.map((copy) => copy.label)).toEqual(["Lait entier"]);

    await store.regularItems.remove(milk);
    expect(await listed()).toEqual(["Lait entier", "Œufs"]);
  });

  it("writes nothing on a device signed out", async () => {
    await markSignedOut(db, { revocationPending: false });
    await expect(
      store.regularItems.create({ label: "Lait", storeId: null }),
    ).rejects.toThrow(DeviceLockedError);
    expect(await db.regularItems.count()).toBe(0);
  });
});

describe("the taken articles of a store cleared from the list (ticket #162)", () => {
  let clock = "2026-12-21T09:00:00.000Z";
  let timed: LocalStore;
  let market: string;
  const at = (time: string) => `2026-12-21T${time}:00.000Z`;
  const TUESDAY_LUNCH = { date: "2026-12-22", slot: "lunch" } as const;

  beforeEach(async () => {
    clock = at("09:00");
    timed = createLocalStore(db, { now: () => new Date(clock) });
    market = await store.stores.create({ label: "Marché" });
  });

  const list = async () => selectShoppingList(await readSnapshot(db), TODAY);
  const lineOf = async (label: string) =>
    (await list()).lines.find(
      (line) => line.labelKey === normalizeLabel(label),
    )!;
  const labels = async () => (await list()).lines.map((line) => line.label);
  const check = async (...names: string[]) => {
    for (const name of names) {
      await timed.shopping.setChecked(await lineOf(name), true);
    }
  };
  /** What the screen gives: the taken lines of a store. */
  const takenOf = async (storeId: string | null) =>
    (await list()).lines.filter(
      (line) => line.storeId === storeId && line.checked,
    );

  /**
   * In « Marché »: « Câpres » for two meals and typed by hand, « Moutarde »
   * and « Riz » typed by hand. Without store: a dish without ingredient, and
   * « Piles » typed by hand.
   */
  async function fill() {
    const capers = await store.dishes.save({
      name: "Plat aux câpres",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: market }],
    });
    const gratin = await store.dishes.save({
      name: "Gratin",
      categoryIds: [],
      ingredients: [],
    });
    await store.meals.addDishes(MONDAY_DINNER, [capers, gratin]);
    await store.meals.addDishes(TUESDAY_LUNCH, [capers]);
    for (const label of ["câpres", "Moutarde", "Riz"]) {
      await timed.shopping.addItem({ label, storeId: market });
    }
    await timed.shopping.addItem({ label: "Piles", storeId: null });
  }

  it("takes out every source of the taken lines of the store in one transaction, and nothing else", async () => {
    await fill();
    await check("Câpres", "Moutarde", "Gratin", "Piles");
    const before = await readDataset(db);
    const queued = (await mutations()).length;
    clock = at("09:05");

    const cleared = await timed.shopping.clearTaken(await takenOf(market));

    expect(cleared.count).toBe(2);
    expect(cleared.marked).toHaveLength(2);
    expect(cleared.deleted).toHaveLength(2);
    // The other store keeps its taken ones, this one its article to buy.
    expect((await labels()).sort()).toEqual(["Gratin", "Piles", "Riz"]);
    expect(await takenOf(null)).toHaveLength(2);

    // An article of the menu is marked, one typed by hand is deleted.
    const items = await db.shoppingItems.toArray();
    const planned = items.filter((item) => item.kind === "planned");
    expect(planned).toHaveLength(2);
    for (const item of planned) {
      expect(item).toMatchObject({
        checked: true,
        removed: true,
        removedAt: at("09:05"),
        deletedAt: null,
      });
    }
    const manual = items.filter((item) => item.kind === "manual");
    expect(
      manual
        .filter((item) => item.deletedAt !== null)
        .map((item) => item.label)
        .sort(),
    ).toEqual(["Moutarde", "câpres"]);
    expect(manual.every((item) => item.removed !== true)).toBe(true);

    // One gesture, and the menu as it was.
    const written = (await mutations()).slice(queued);
    expect(written).toHaveLength(4);
    expect(new Set(written.map((mutation) => mutation.batchId)).size).toBe(1);
    const after = await readDataset(db);
    expect(after.mealDishes).toEqual(before.mealDishes);
    expect(after.dishes).toEqual(before.dishes);
    expect(after.dishIngredients).toEqual(before.dishIngredients);
    expect(after.shoppingDishes).toEqual(before.shoppingDishes);
  });

  it("clears « Sans magasin », a dish without ingredient included", async () => {
    await fill();
    await check("Moutarde", "Gratin", "Piles");
    clock = at("09:05");

    const cleared = await timed.shopping.clearTaken(await takenOf(null));

    expect(cleared.count).toBe(2);
    expect((await labels()).sort()).toEqual(["Câpres", "Moutarde", "Riz"]);
    expect(await db.shoppingDishes.toArray()).toMatchObject([
      { checked: true, removed: true, removedAt: at("09:05") },
    ]);
  });

  it("« Annuler » puts them all back, taken, at their place", async () => {
    await fill();
    await check("Câpres", "Moutarde");
    const before = (await list()).lines;
    clock = at("09:05");
    const cleared = await timed.shopping.clearTaken(await takenOf(market));
    clock = at("09:06");

    await timed.shopping.restoreLine(cleared);

    expect((await list()).lines).toEqual(before);
    expect(await takenOf(market)).toHaveLength(2);
  });

  it("writes everything or nothing", async () => {
    await fill();
    await check("Câpres", "Moutarde");
    const before = await readDataset(db);
    const queued = await countPendingMutations(db);
    clock = at("09:05");
    const lines = await takenOf(market);
    const refuse = () => {
      throw new Error("disk full");
    };
    db.shoppingItems.hook("updating", function (changes) {
      if ("deletedAt" in changes) refuse();
    });

    await expect(timed.shopping.clearTaken(lines)).rejects.toThrow();

    expect(await readDataset(db)).toEqual(before);
    expect(await countPendingMutations(db)).toBe(queued);
  });

  it("leaves a line checked in part, and one unchecked since it was shown", async () => {
    await fill();
    await check("Câpres", "Moutarde");
    const shown = await takenOf(market);
    // Meanwhile, from the other device: one meal of « Câpres » is to buy
    // again.
    const capers = await lineOf("Câpres");
    clock = at("09:04");
    await timed.shopping.setChecked({ sources: [capers.sources[0]] }, false);
    clock = at("09:05");

    const cleared = await timed.shopping.clearTaken(shown);

    expect(cleared).toMatchObject({ count: 1, marked: [] });
    expect((await lineOf("Câpres")).sources).toHaveLength(3);
    expect(await lineOf("Moutarde")).toBeUndefined();
  });

  it("finds nothing the second time, and « Annuler » brings back nothing deleted before", async () => {
    await fill();
    await check("Câpres", "Moutarde");
    const shown = await takenOf(market);
    const mustard = (await lineOf("Moutarde")).sources[0];
    await timed.shopping.removeItem(mustard.itemId);
    clock = at("09:05");
    const first = await timed.shopping.clearTaken(shown);
    expect(first.count).toBe(1);
    const queued = await countPendingMutations(db);

    clock = at("09:06");
    expect(await timed.shopping.clearTaken(shown)).toEqual({
      marked: [],
      deleted: [],
      count: 0,
    });
    expect(await countPendingMutations(db)).toBe(queued);

    await timed.shopping.restoreLine(first);
    expect(await lineOf("Câpres")).toMatchObject({ checked: true });
    expect(await lineOf("Moutarde")).toBeUndefined();
  });

  it("an article typed again after goes to the end of the store, to buy", async () => {
    for (const label of ["Moutarde", "Riz"]) {
      await timed.shopping.addItem({ label, storeId: market });
    }
    await check("Moutarde");
    clock = at("09:05");
    await timed.shopping.clearTaken(await takenOf(market));
    await timed.shopping.addItem({ label: "Moutarde", storeId: market });
    expect(await labels()).toEqual(["Riz", "Moutarde"]);
    expect(await lineOf("Moutarde")).toMatchObject({ checked: false });
  });
});

describe("the regular items added to the list (ticket #164)", () => {
  let clock: string;
  let timed: LocalStore;
  let market: string;
  let bakery: string;
  const at = (time: string) => `2026-12-21T${time}:00.000Z`;

  beforeEach(async () => {
    clock = at("09:00");
    timed = createLocalStore(db, { now: () => new Date(clock) });
    market = await store.stores.create({ label: "Marché" });
    bakery = await store.stores.create({ label: "Boulangerie" });
  });

  const lines = async () =>
    selectShoppingList(await readSnapshot(db), TODAY).lines;
  const linesOf = async (label: string) =>
    (await lines()).filter((line) => line.labelKey === normalizeLabel(label));
  /** What the household sees of an article: its lines and their state. */
  const seen = async (label: string) =>
    (await linesOf(label)).map(({ storeId, checked, notUrgent }) => ({
      storeId,
      state: checked ? "taken" : notUrgent ? "notUrgent" : "toBuy",
    }));
  /** « Câpres », bought in « Marché » for a meal of the window. */
  const planCapers = async () => {
    const dish = await store.dishes.save({
      name: "Plat aux câpres",
      categoryIds: [],
      ingredients: [{ label: "Câpres", defaultStoreId: market }],
    });
    await store.meals.addDishes(MONDAY_DINNER, [dish]);
  };

  it("creates one article per name in one gesture, each in its store, in the order given", async () => {
    const queued = (await mutations()).length;

    const ids = await timed.shopping.addRegularItems([
      { label: "Lait", storeId: market },
      { label: "Pain", storeId: bakery },
      { label: "Piles", storeId: null },
      { label: " lait ", storeId: bakery },
    ]);

    expect(ids).toHaveLength(3);
    const written = (await mutations()).slice(queued);
    expect(
      written.map(({ table, type, rowId }) => [table, type, rowId]),
    ).toEqual(ids.map((id) => ["shoppingItems", "create", id]));
    expect(new Set(written.map((mutation) => mutation.batchId)).size).toBe(1);
    expect(await db.shoppingItems.bulkGet(ids)).toMatchObject([
      { kind: "manual", label: "Lait", storeId: market, checked: false },
      { kind: "manual", label: "Pain", storeId: bakery, checked: false },
      { kind: "manual", label: "Piles", storeId: null, checked: false },
    ]);
    expect((await lines()).map((line) => line.label)).toEqual([
      "Lait",
      "Pain",
      "Piles",
    ]);

    await timed.shopping.removeItems(ids);
    expect(await lines()).toEqual([]);
  });

  it("adds none when one is refused, and keeps what was ticked", async () => {
    await storeRegularCheck(db, TODAY, "r1", true);
    const queued = (await mutations()).length;
    await expect(
      timed.shopping.addRegularItems([
        { label: "Lait", storeId: market },
        { label: "  ", storeId: null },
      ]),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await db.shoppingItems.count()).toBe(0);
    expect(await mutations()).toHaveLength(queued);
    expect(await readRegularChecks(db, TODAY)).toEqual(["r1"]);
  });

  it("forgets what was ticked", async () => {
    await storeRegularCheck(db, TODAY, "r1", true);
    await timed.shopping.addRegularItems([{ label: "Lait", storeId: null }]);
    expect(await readRegularChecks(db, TODAY)).toEqual([]);
  });

  it("writes nothing on a locked device", async () => {
    await markSignedOut(db, { revocationPending: false });
    await expect(
      timed.shopping.addRegularItems([{ label: "Lait", storeId: null }]),
    ).rejects.toBeInstanceOf(DeviceLockedError);
    expect(await db.shoppingItems.count()).toBe(0);
  });

  // The panel gives the store of the line « pas urgent », its own otherwise.
  const CASES: {
    name: string;
    label: string;
    prepare: () => Promise<void>;
    storeId: () => string;
    before: () => unknown;
    after: () => unknown;
  }[] = [
    {
      name: "absent",
      label: "Moutarde",
      prepare: async () => {},
      storeId: () => market,
      before: () => [],
      after: () => [{ storeId: market, state: "toBuy" }],
    },
    {
      name: "taken, typed by hand",
      label: "Moutarde",
      prepare: async () => {
        await timed.shopping.addItem({ label: "Moutarde", storeId: market });
        await timed.shopping.setChecked((await linesOf("Moutarde"))[0]!, true);
      },
      storeId: () => market,
      before: () => [{ storeId: market, state: "taken" }],
      after: () => [{ storeId: market, state: "toBuy" }],
    },
    {
      name: "taken, from the menu",
      label: "Câpres",
      prepare: async () => {
        await planCapers();
        await timed.shopping.setChecked((await linesOf("Câpres"))[0]!, true);
      },
      storeId: () => market,
      before: () => [{ storeId: market, state: "taken" }],
      after: () => [{ storeId: market, state: "toBuy" }],
    },
    {
      name: "taken in another store",
      label: "Moutarde",
      prepare: async () => {
        await timed.shopping.addItem({ label: "Moutarde", storeId: bakery });
        await timed.shopping.setChecked((await linesOf("Moutarde"))[0]!, true);
      },
      storeId: () => market,
      before: () => [{ storeId: bakery, state: "taken" }],
      after: () => [
        { storeId: bakery, state: "taken" },
        { storeId: market, state: "toBuy" },
      ],
    },
    {
      name: "« pas urgent » in another store than its own",
      label: "Moutarde",
      prepare: async () => {
        await timed.shopping.addItem({ label: "Moutarde", storeId: bakery });
        await timed.shopping.setNotUrgent(
          (await linesOf("Moutarde"))[0]!,
          true,
        );
      },
      storeId: () => bakery,
      before: () => [{ storeId: bakery, state: "notUrgent" }],
      after: () => [{ storeId: bakery, state: "toBuy" }],
    },
    {
      name: "« pas urgent », from the menu",
      label: "Câpres",
      prepare: async () => {
        await planCapers();
        await timed.shopping.setNotUrgent((await linesOf("Câpres"))[0]!, true);
      },
      storeId: () => market,
      before: () => [{ storeId: market, state: "notUrgent" }],
      after: () => [{ storeId: market, state: "toBuy" }],
    },
    {
      name: "taken out of the list, from the menu (ticket #159)",
      label: "Câpres",
      prepare: async () => {
        await planCapers();
        await timed.shopping.removeLine((await linesOf("Câpres"))[0]!);
      },
      storeId: () => market,
      before: () => [],
      after: () => [{ storeId: market, state: "toBuy" }],
    },
  ];

  it.each(CASES)(
    "is to buy again, and « Annuler » puts the list back: $name",
    async ({ label, prepare, storeId, before, after }) => {
      await prepare();
      const rows = await db.shoppingItems.toArray();
      expect(await seen(label)).toEqual(before());
      clock = at("10:00");

      const ids = await timed.shopping.addRegularItems([
        { label, storeId: storeId() },
      ]);
      const sorted = (await seen(label)).sort((a, b) =>
        a.state === b.state ? 0 : a.state === "taken" ? -1 : 1,
      );
      expect(sorted).toEqual(after());
      // Nothing that was there is written.
      expect(
        (await db.shoppingItems.toArray()).filter(
          (row) => !ids.includes(row.id),
        ),
      ).toEqual(rows);

      await timed.shopping.removeItems(ids);
      expect(await seen(label)).toEqual(before());
    },
  );
});

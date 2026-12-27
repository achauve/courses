/**
 * Every row of the case table of ADR 0001, § 6.2, against a real Postgres.
 * A and B are the two members of the household; unless a test says
 * otherwise, the mutation of A reaches the server first, and B made theirs
 * without having seen it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  openRuntimeDatabase,
  type RuntimeDatabase,
  type TestDatabase,
} from "@/db/testing";
import {
  conflictCopyId,
  mealRemarkId,
  newId,
  regularItemId,
  shoppingOrderId,
  shoppingPlaceId,
} from "@/lib/model/ids";
import type {
  ShoppingItem,
  ShoppingOrder,
  ShoppingPlace,
} from "@/lib/model/schema";
import { isNotUrgent, isRemoved, placeOf } from "@/lib/model/shopping-list";
import type { TableName } from "@/lib/model/tables";
import type { PushedMutation } from "@/lib/sync/protocol";

import {
  ALICE,
  BOB,
  TestDevice,
  at,
  dishCategory,
  fields,
  householdSettings,
  mealDish,
  openSyncDatabase,
  plannedItem,
  readRow,
  rowsWhere,
  SERVER_NOW,
  shoppingDish,
  statuses,
} from "./testing";

let database: TestDatabase;
/**
 * Every push goes through this connection, as in production: a database user
 * that only reads and writes the data (ticket #252). A case that asks for
 * more fails here. The test reads the server's state through `database`.
 */
let runtime: RuntimeDatabase;
let a: TestDevice;
let b: TestDevice;

beforeAll(async () => {
  database = await openSyncDatabase();
  runtime = await openRuntimeDatabase(database);
});

afterAll(async () => {
  await runtime.close();
  await database.close();
});

beforeEach(() => {
  a = new TestDevice(database, ALICE, runtime.client);
  b = new TestDevice(database, BOB, runtime.client);
});

/** Both devices have received everything the server has. */
async function bothSync(): Promise<void> {
  await a.sync();
  await b.sync();
}

const NO_MENTION = {
  conflictOf: null,
  conflictKind: null,
  conflictBy: null,
  conflictAt: null,
};

describe("edit against edit: the incoming version goes to a copy", () => {
  it("dish renamed on both sides", async () => {
    const dishId = newId();
    const ingredientId = newId();
    const meal = mealDish("2026-12-21", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish("Gratin")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Pommes de terre"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();

    await a.apply(a.update("dishes", dishId, { name: "Gratin dauphinois" }));
    const rename = b.update(
      "dishes",
      dishId,
      { name: "Gratin de pommes de terre" },
      { at: at("18:42") },
    );
    const response = await b.push([rename]);

    const copyId = conflictCopyId(rename.id);
    expect(response.results).toEqual([
      {
        id: rename.id,
        status: "conflict",
        conflict: { kind: "edit", table: "dishes", rowId: copyId },
      },
    ]);
    // The dish of A is untouched, with its ingredients and its meals.
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Gratin dauphinois",
      deletedAt: null,
      ...NO_MENTION,
    });
    expect(
      await rowsWhere(database, "dishIngredients", "dishId", dishId),
    ).toHaveLength(1);
    expect(
      await rowsWhere(database, "mealDishes", "dishId", dishId),
    ).toHaveLength(1);
    // The version of B is kept in a copy of the card alone.
    expect(await readRow(database, "dishes", copyId)).toMatchObject({
      name: "Gratin de pommes de terre",
      deletedAt: null,
      conflictOf: dishId,
      conflictKind: "edit",
      conflictBy: BOB.userId,
      conflictAt: at("18:42"),
    });
    expect(
      await rowsWhere(database, "dishIngredients", "dishId", copyId),
    ).toHaveLength(0);
    expect(
      await rowsWhere(database, "mealDishes", "dishId", copyId),
    ).toHaveLength(0);
    // The device gets both rows back.
    expect(response.rows.dishes?.map((row) => row.id).sort()).toEqual(
      [dishId, copyId].sort(),
    );
  });

  it("dish store chosen differently on both sides (ticket #124)", async () => {
    const dishId = newId();
    const market = newId();
    const baker = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Pizza")),
      a.create("stores", market, fields.store("Marché")),
      a.create("stores", baker, fields.store("Boulangerie", 2)),
    );
    await bothSync();

    await a.apply(a.update("dishes", dishId, { defaultStoreId: market }));
    const choice = b.update(
      "dishes",
      dishId,
      { defaultStoreId: baker },
      { at: at("18:42") },
    );
    const response = await b.push([choice]);

    const copyId = conflictCopyId(choice.id);
    expect(response.results).toEqual([
      {
        id: choice.id,
        status: "conflict",
        conflict: { kind: "edit", table: "dishes", rowId: copyId },
      },
    ]);
    // No last gesture wins: the store of A stays, that of B is in a copy.
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      defaultStoreId: market,
      ...NO_MENTION,
    });
    expect(await readRow(database, "dishes", copyId)).toMatchObject({
      name: "Pizza",
      defaultStoreId: baker,
      conflictOf: dishId,
      conflictKind: "edit",
      conflictBy: BOB.userId,
    });
  });

  it("ingredient line changed on both sides, on the same field", async () => {
    const dishId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Soupe")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Carottes"),
      ),
    );
    await bothSync();

    await a.apply(
      a.update("dishIngredients", ingredientId, { label: "Carottes bio" }),
    );
    const change = b.update("dishIngredients", ingredientId, {
      label: "Carottes nouvelles",
    });
    const response = await b.push([change]);

    expect(statuses(response)).toEqual(["conflict"]);
    const lines = await rowsWhere(
      database,
      "dishIngredients",
      "dishId",
      dishId,
    );
    // Two lines in the dish: the one of A, and the one of B, flagged.
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.id === ingredientId)).toMatchObject({
      label: "Carottes bio",
      ...NO_MENTION,
    });
    expect(
      lines.find((line) => line.id === conflictCopyId(change.id)),
    ).toMatchObject({
      label: "Carottes nouvelles",
      position: 1,
      conflictOf: ingredientId,
      conflictKind: "edit",
      conflictBy: BOB.userId,
    });
  });

  it("category renamed on both sides", async () => {
    const categoryId = newId();
    const dishId = newId();
    const link = dishCategory(dishId, categoryId);
    await a.apply(
      a.create("categories", categoryId, fields.category("Plats")),
      a.create("dishes", dishId, fields.dish("Lasagnes")),
      a.create("dishCategories", link.id, link.fields),
    );
    await bothSync();

    await a.apply(
      a.update("categories", categoryId, { label: "Plats principaux" }),
    );
    const rename = b.update("categories", categoryId, {
      label: "Plats du soir",
    });
    expect(statuses(await b.push([rename]))).toEqual(["conflict"]);

    const copyId = conflictCopyId(rename.id);
    expect(await readRow(database, "categories", categoryId)).toMatchObject({
      label: "Plats principaux",
      ...NO_MENTION,
    });
    expect(await readRow(database, "categories", copyId)).toMatchObject({
      label: "Plats du soir",
      conflictOf: categoryId,
      conflictKind: "edit",
      conflictBy: BOB.userId,
    });
    // The dishes stay attached to the category of A; the copy has none.
    expect(
      await rowsWhere(database, "dishCategories", "categoryId", categoryId),
    ).toHaveLength(1);
    expect(
      await rowsWhere(database, "dishCategories", "categoryId", copyId),
    ).toHaveLength(0);
  });
});

describe("free text entries of a meal", () => {
  const meal = ["2026-12-24", "dinner"] as const;

  it("added offline to the same meal on both sides: both are kept", async () => {
    // A meal of its own: the other tests of this file write in `meal`.
    const newYear = ["2026-12-31", "dinner"] as const;
    const ofA = newId();
    const ofB = newId();
    await a.apply(
      a.create("mealNotes", ofA, fields.mealNote(...newYear, "Restes")),
    );
    const response = await b.push([
      b.create("mealNotes", ofB, fields.mealNote(...newYear, "Restes")),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    // Same text, two gestures: two lines, as the household wrote them.
    const notes = await rowsWhere(database, "mealNotes", "date", newYear[0]);
    expect(notes.map((row) => row.id).sort()).toEqual([ofA, ofB].sort());
    for (const row of notes) {
      expect(row).toMatchObject({ label: "Restes", deletedAt: null });
      expect(row).toMatchObject(NO_MENTION);
    }
  });

  it("text corrected on both sides: the incoming version goes to a copy", async () => {
    const id = newId();
    await a.apply(a.create("mealNotes", id, fields.mealNote(...meal, "Resto")));
    await bothSync();

    await a.apply(a.update("mealNotes", id, { label: "Restaurant" }));
    const correction = b.update("mealNotes", id, { label: "Chez Paul" });
    expect(statuses(await b.push([correction]))).toEqual(["conflict"]);

    expect(await readRow(database, "mealNotes", id)).toMatchObject({
      label: "Restaurant",
      ...NO_MENTION,
    });
    // The copy stays in the same meal, next to the original.
    expect(
      await readRow(database, "mealNotes", conflictCopyId(correction.id)),
    ).toMatchObject({
      date: meal[0],
      slot: meal[1],
      label: "Chez Paul",
      deletedAt: null,
      conflictOf: id,
      conflictKind: "edit",
      conflictBy: BOB.userId,
    });
  });

  it.each(["A first", "B first"] as const)(
    "taken out by A while B corrects it: kept with the correction and flagged (%s)",
    async (order) => {
      const id = newId();
      await a.apply(
        a.create("mealNotes", id, fields.mealNote(...meal, "Resto")),
      );
      await bothSync();

      const removal = [a.remove("mealNotes", id, { at: at("12:05") })];
      const correction = [b.update("mealNotes", id, { label: "Restaurant" })];
      if (order === "A first") {
        expect(statuses(await a.push(removal))).toEqual(["applied"]);
        expect(statuses(await b.push(correction))).toEqual(["conflict"]);
      } else {
        expect(statuses(await b.push(correction))).toEqual(["applied"]);
        expect(statuses(await a.push(removal))).toEqual(["conflict"]);
      }

      expect(await readRow(database, "mealNotes", id)).toMatchObject({
        label: "Restaurant",
        deletedAt: null,
        conflictOf: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
        conflictAt: at("12:05"),
      });
      expect(
        await rowsWhere(database, "mealNotes", "conflictOf", id),
      ).toHaveLength(0);
    },
  );
});

describe("merged without a mention", () => {
  it("ingredient line: A changes the label, B another field", async () => {
    const dishId = newId();
    const storeId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Tarte")),
      a.create("stores", storeId, fields.store("Marché")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Pommes"),
      ),
    );
    await bothSync();

    await a.apply(
      a.update("dishIngredients", ingredientId, { label: "Pommes golden" }),
    );
    const response = await b.push([
      b.update("dishIngredients", ingredientId, { defaultStoreId: storeId }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    const lines = await rowsWhere(
      database,
      "dishIngredients",
      "dishId",
      dishId,
    );
    // One line, with the label of A and the store of B.
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      label: "Pommes golden",
      defaultStoreId: storeId,
      ...NO_MENTION,
    });
  });

  it("A renames the dish, B chooses its store (ticket #124)", async () => {
    const dishId = newId();
    const market = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Pizza")),
      a.create("stores", market, fields.store("Marché")),
    );
    await bothSync();

    await a.apply(a.update("dishes", dishId, { name: "Pizza maison" }));
    const response = await b.push([
      b.update("dishes", dishId, { defaultStoreId: market }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Pizza maison",
      defaultStoreId: market,
      ...NO_MENTION,
    });
  });

  it("dish removed from a meal by A while B edits the card of the dish", async () => {
    const dishId = newId();
    const meal = mealDish("2026-12-22", "lunch", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish("Quiche")),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();

    await a.apply(a.remove("mealDishes", meal.id));
    const response = await b.push([
      b.update("dishes", dishId, { name: "Quiche lorraine" }),
    ]);

    // Two different rows: the dish leaves the meal, its card is renamed.
    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "mealDishes", meal.id)).toMatchObject({
      deletedAt: at("10:00"),
      ...NO_MENTION,
    });
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Quiche lorraine",
      deletedAt: null,
      ...NO_MENTION,
    });
  });

  it("same meal slot filled offline on both sides", async () => {
    const soup = newId();
    const salad = newId();
    const cake = newId();
    await a.apply(
      a.create("dishes", soup, fields.dish("Soupe")),
      a.create("dishes", salad, fields.dish("Salade")),
      a.create("dishes", cake, fields.dish("Gâteau")),
    );
    await bothSync();

    const slot = ["2026-12-23", "dinner"] as const;
    const ofA = [mealDish(...slot, soup), mealDish(...slot, salad)];
    const ofB = [mealDish(...slot, salad), mealDish(...slot, cake)];
    await a.apply(
      ...ofA.map((row) => a.create("mealDishes", row.id, row.fields)),
    );
    const response = await b.push(
      ofB.map((row) => b.create("mealDishes", row.id, row.fields)),
    );

    expect(statuses(response)).toEqual(["applied", "applied"]);
    const planned = await rowsWhere(
      database,
      "mealDishes",
      "date",
      "2026-12-23",
    );
    // The dishes of A and those of B; the one chosen twice appears once.
    expect(planned.map((row) => row.dishId).sort()).toEqual(
      [soup, salad, cake].sort(),
    );
    for (const row of planned) {
      expect(row).toMatchObject({ deletedAt: null, ...NO_MENTION });
    }
  });

  it("item checked by one and by the other", async () => {
    const itemId = newId();
    await a.apply(a.create("shoppingItems", itemId, fields.manualItem("Lait")));
    await bothSync();

    await a.apply(
      a.update(
        "shoppingItems",
        itemId,
        { checked: true, checkedAt: at("10:00") },
        { at: at("10:00") },
      ),
    );
    const response = await b.push([
      b.update(
        "shoppingItems",
        itemId,
        { checked: true, checkedAt: at("10:02") },
        { at: at("10:02") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    const items = await rowsWhere(database, "shoppingItems", "label", "Lait");
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ checked: true, ...NO_MENTION });
  });
});

describe("checked state of a shopping item: the last gesture wins", () => {
  /** A checks at 10:00, offline; B checked at 9:50 then unchecked at 10:05. */
  async function scenario(order: "A first" | "B first") {
    const dishId = newId();
    const ingredientId = newId();
    const meal = mealDish("2026-12-24", "lunch", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Poulet ${newId()}`)),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Poulet"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();

    // The state of a planned ingredient is created by the first gesture.
    const ofA = plannedItem(meal.id, ingredientId, true, at("10:00"));
    const ofB = plannedItem(meal.id, ingredientId, true, at("09:50"));
    const fromA = [
      a.create("shoppingItems", ofA.id, ofA.fields, { at: at("10:00") }),
    ];
    const fromB = [
      b.create("shoppingItems", ofB.id, ofB.fields, { at: at("09:50") }),
      b.update(
        "shoppingItems",
        ofB.id,
        { checked: false, checkedAt: at("10:05") },
        { at: at("10:05") },
      ),
    ];
    const responses =
      order === "A first"
        ? [await a.push(fromA), await b.push(fromB)]
        : [await b.push(fromB), await a.push(fromA)];
    return {
      statuses: responses.flatMap(statuses),
      items: await rowsWhere(database, "shoppingItems", "mealDishId", meal.id),
    };
  }

  it.each(["A first", "B first"] as const)(
    "unchecked, since B unchecked after A checked (%s)",
    async (order) => {
      const result = await scenario(order);

      expect(result.statuses).toEqual(["applied", "applied", "applied"]);
      // One item, no copy, in the state of the most recent gesture.
      expect(result.items).toHaveLength(1);
      expect(result.items[0]).toMatchObject({
        checked: false,
        checkedAt: at("10:05"),
        ...NO_MENTION,
      });
    },
  );

  it.each(["A first", "B first"] as const)(
    "applies to a dish without ingredient the same way (%s)",
    async (order) => {
      const dishId = newId();
      const meal = mealDish("2026-12-24", "dinner", dishId);
      await a.apply(
        a.create("dishes", dishId, fields.dish(`Lasagnes ${newId()}`)),
        a.create("mealDishes", meal.id, meal.fields),
      );
      await bothSync();

      const ofA = shoppingDish(meal.id, true, at("10:00"));
      const ofB = shoppingDish(meal.id, true, at("09:50"));
      const fromA = [
        a.create("shoppingDishes", ofA.id, ofA.fields, { at: at("10:00") }),
      ];
      const fromB = [
        b.create("shoppingDishes", ofB.id, ofB.fields, { at: at("09:50") }),
        b.update(
          "shoppingDishes",
          ofB.id,
          { checked: false, checkedAt: at("10:05") },
          { at: at("10:05") },
        ),
      ];
      const responses =
        order === "A first"
          ? [await a.push(fromA), await b.push(fromB)]
          : [await b.push(fromB), await a.push(fromA)];

      expect(responses.flatMap(statuses)).toEqual([
        "applied",
        "applied",
        "applied",
      ]);
      const rows = await rowsWhere(
        database,
        "shoppingDishes",
        "mealDishId",
        meal.id,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        checked: false,
        checkedAt: at("10:05"),
        ...NO_MENTION,
      });
    },
  );

  it("brings a time in the future back to the time of the server", async () => {
    const itemId = newId();
    await a.apply(
      a.create("shoppingItems", itemId, fields.manualItem("Beurre")),
    );
    await bothSync();

    // The clock of A is a day ahead; B unchecks afterwards, in real time.
    const serverNow = new Date(at("11:00"));
    await a.push(
      [
        a.update(
          "shoppingItems",
          itemId,
          { checked: true, checkedAt: "2026-12-21T11:00:00.000Z" },
          { at: "2026-12-21T11:00:00.000Z" },
        ),
      ],
      serverNow,
    );
    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      checked: true,
      checkedAt: at("11:00"),
    });

    await b.push(
      [
        b.update(
          "shoppingItems",
          itemId,
          { checked: false, checkedAt: at("11:30") },
          { at: at("11:30") },
        ),
      ],
      new Date(at("11:31")),
    );
    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      checked: false,
      checkedAt: at("11:30"),
    });
  });

  it("lets the gesture that arrives last win at the same time", async () => {
    const itemId = newId();
    await a.apply(a.create("shoppingItems", itemId, fields.manualItem("Sel")));
    await bothSync();

    const gesture = (device: TestDevice, checked: boolean) =>
      device.update(
        "shoppingItems",
        itemId,
        { checked, checkedAt: at("12:00") },
        { at: at("12:00") },
      );
    await a.apply(gesture(a, true));
    await b.apply(gesture(b, false));

    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      checked: false,
    });
  });

  it("ignores a gesture older than the one the server has", async () => {
    const itemId = newId();
    await a.apply(
      a.create("shoppingItems", itemId, fields.manualItem("Poivre")),
    );
    await bothSync();

    await a.apply(
      a.update(
        "shoppingItems",
        itemId,
        { checked: true, checkedAt: at("15:00") },
        { at: at("15:00") },
      ),
    );
    const response = await b.push([
      b.update(
        "shoppingItems",
        itemId,
        { checked: false, checkedAt: at("14:00") },
        { at: at("14:00") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      checked: true,
      checkedAt: at("15:00"),
      ...NO_MENTION,
    });
  });
});

describe("default store of the household: the last gesture wins (ticket #101)", () => {
  async function twoStores(): Promise<[string, string]> {
    const market = newId();
    const grocer = newId();
    await a.apply(
      a.create("stores", market, fields.store("Marché", 1)),
      a.create("stores", grocer, fields.store("Primeur", 2)),
    );
    await bothSync();
    return [market, grocer];
  }

  it("chosen for the first time on both sides: one default store, the latest, without copy", async () => {
    const [market, grocer] = await twoStores();
    // Both devices create the one row of the settings, offline.
    const ofA = householdSettings(market, at("10:05"));
    const ofB = householdSettings(grocer, at("10:00"));

    await a.apply(a.create("householdSettings", ofA.id, ofA.fields));
    const response = await b.push([
      b.create("householdSettings", ofB.id, ofB.fields, { at: at("10:00") }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    const rows = await rowsWhere(database, "householdSettings", "id", ofA.id);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      defaultStoreId: market,
      defaultStoreChosenAt: at("10:05"),
      ...NO_MENTION,
    });
    expect(
      (
        await database.client.query(
          "select count(*)::int as n from household_settings",
        )
      ).rows[0].n,
    ).toBe(1);
  });

  it("changed on both sides: the later gesture wins, whichever arrives first", async () => {
    const [market, grocer] = await twoStores();
    const first = householdSettings(market, at("09:00"));
    await a.apply(a.create("householdSettings", first.id, first.fields));
    await bothSync();

    await b.apply(
      b.update(
        "householdSettings",
        first.id,
        { defaultStoreId: grocer, defaultStoreChosenAt: at("10:10") },
        { at: at("10:10") },
      ),
    );
    const response = await a.push([
      a.update(
        "householdSettings",
        first.id,
        { defaultStoreId: null, defaultStoreChosenAt: at("10:00") },
        { at: at("10:00") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(
      await readRow(database, "householdSettings", first.id),
    ).toMatchObject({
      defaultStoreId: grocer,
      defaultStoreChosenAt: at("10:10"),
      ...NO_MENTION,
    });
  });

  it("chosen while the other deletes that store: nothing is revived, no default store is read", async () => {
    const [market] = await twoStores();
    await a.apply(a.remove("stores", market, { at: at("10:00") }));
    const choice = householdSettings(market, at("10:05"));

    const response = await b.push([
      b.create("householdSettings", choice.id, choice.fields, {
        at: at("10:05"),
      }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    // The store stays deleted: the screens read a deleted default store as
    // none, and the dishes go « Sans magasin ».
    expect(await readRow(database, "stores", market)).toMatchObject({
      deletedAt: at("10:00"),
      ...NO_MENTION,
    });
  });
});

describe("edit against delete: the element is kept and flagged", () => {
  it.each(["A first", "B first"] as const)(
    "element deleted on one side and modified on the other (%s)",
    async (order) => {
      const dishId = newId();
      await a.apply(a.create("dishes", dishId, fields.dish("Risotto")));
      await bothSync();

      const deletion = [a.remove("dishes", dishId, { at: at("18:42") })];
      const rename = [
        b.update("dishes", dishId, { name: "Risotto aux cèpes" }),
      ];
      const [first, second] =
        order === "A first"
          ? [await a.push(deletion), await b.push(rename)]
          : [await b.push(rename), await a.push(deletion)];

      expect(statuses(first!)).toEqual(["applied"]);
      expect(second!.results[0]).toMatchObject({
        status: "conflict",
        conflict: { kind: "delete", table: "dishes", rowId: dishId },
      });
      // Kept with the modification, flagged in the name of who deleted it,
      // whatever the order of arrival. No copy.
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        name: "Risotto aux cèpes",
        deletedAt: null,
        conflictOf: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
        conflictAt: at("18:42"),
      });
      expect(
        await rowsWhere(database, "dishes", "conflictOf", dishId),
      ).toHaveLength(0);
    },
  );

  it.each(["A first", "B first"] as const)(
    "dish removed from a meal by A while B changes that link (%s)",
    async (order) => {
      const dishId = newId();
      const meal = mealDish("2026-12-25", "dinner", dishId);
      await a.apply(
        a.create("dishes", dishId, fields.dish(`Dinde ${newId()}`)),
        a.create("mealDishes", meal.id, meal.fields),
      );
      await bothSync();

      // A link has no field to change: the only modification B can make is
      // to take the dish out of the meal and put it back.
      const removal = [a.remove("mealDishes", meal.id, { at: at("09:15") })];
      const change = [
        b.remove("mealDishes", meal.id),
        b.update("mealDishes", meal.id, { deletedAt: null }),
      ];
      if (order === "A first") {
        expect(statuses(await a.push(removal))).toEqual(["applied"]);
        expect(statuses(await b.push(change))).toEqual(["applied", "conflict"]);
      } else {
        expect(statuses(await b.push(change))).toEqual(["applied", "applied"]);
        expect(statuses(await a.push(removal))).toEqual(["conflict"]);
      }

      // The dish stays in the meal, flagged "deletion by A".
      expect(await readRow(database, "mealDishes", meal.id)).toMatchObject({
        deletedAt: null,
        conflictOf: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
        conflictAt: at("09:15"),
      });
      expect(
        await rowsWhere(database, "mealDishes", "dishId", dishId),
      ).toHaveLength(1);
    },
  );

  it.each(["A first", "B first"] as const)(
    "dish deleted by A while B adds an ingredient to it (%s)",
    async (order) => {
      const dishId = newId();
      const ingredientId = newId();
      await a.apply(a.create("dishes", dishId, fields.dish("Curry")));
      await bothSync();

      const deletion = [a.remove("dishes", dishId, { at: at("07:30") })];
      const addition = [
        b.create(
          "dishIngredients",
          ingredientId,
          fields.ingredient(dishId, "Lait de coco"),
        ),
      ];
      const [first, second] =
        order === "A first"
          ? [await a.push(deletion), await b.push(addition)]
          : [await b.push(addition), await a.push(deletion)];

      expect(statuses(first!)).toEqual(["applied"]);
      expect(second!.results[0]).toMatchObject({
        status: "conflict",
        conflict: { kind: "delete", table: "dishes", rowId: dishId },
      });
      // The dish is kept, with the new ingredient, and flagged.
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        name: "Curry",
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
        conflictAt: at("07:30"),
      });
      expect(
        await readRow(database, "dishIngredients", ingredientId),
      ).toMatchObject({
        label: "Lait de coco",
        deletedAt: null,
        ...NO_MENTION,
      });
      // The device that hit the conflict gets the dish back, alive.
      expect(second!.rows.dishes?.[0]).toMatchObject({
        id: dishId,
        deletedAt: null,
      });
    },
  );

  it("an element without a label can only have a deletion conflict", async () => {
    const dishId = newId();
    const meal = mealDish("2026-12-26", "lunch", dishId);
    await a.apply(a.create("dishes", dishId, fields.dish(`Pizza ${newId()}`)));
    await bothSync();

    // Created on both sides with the same identifier: one link, no copy.
    await a.apply(a.create("mealDishes", meal.id, meal.fields));
    await b.apply(b.create("mealDishes", meal.id, meal.fields));
    expect(
      await rowsWhere(database, "mealDishes", "dishId", dishId),
    ).toHaveLength(1);

    // B removes it; A, who has not seen that removal, takes it out and puts
    // it back.
    await bothSync();
    await b.apply(b.remove("mealDishes", meal.id, { at: at("13:00") }));
    const response = await a.push([
      a.remove("mealDishes", meal.id),
      a.update("mealDishes", meal.id, { deletedAt: null }),
    ]);

    expect(statuses(response)).toEqual(["applied", "conflict"]);
    const links = await rowsWhere(database, "mealDishes", "dishId", dishId);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({
      deletedAt: null,
      conflictOf: null,
      conflictKind: "delete",
      conflictBy: BOB.userId,
      conflictAt: at("13:00"),
    });
  });
});

describe("what is not a conflict", () => {
  it("the same field brought to the same value on both sides", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Crepes")));
    await bothSync();

    await a.apply(a.update("dishes", dishId, { name: "Crêpes" }));
    // Compared without the spaces around the text.
    const response = await b.push([
      b.update("dishes", dishId, { name: "  Crêpes " }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await rowsWhere(database, "dishes", "conflictOf", dishId)).toEqual(
      [],
    );
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Crêpes",
      ...NO_MENTION,
    });
  });

  it("a modification made knowing the latest version", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Pâtes")));
    await bothSync();

    await a.apply(a.update("dishes", dishId, { name: "Pâtes au pesto" }));
    await b.sync();
    const response = await b.push([
      b.update("dishes", dishId, { name: "Pâtes au pistou" }),
    ]);

    // An ordinary modification: it replaces the previous value.
    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Pâtes au pistou",
      ...NO_MENTION,
    });
  });

  it("a deletion on both sides", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Flan")));
    await bothSync();

    await a.apply(a.remove("dishes", dishId, { at: at("08:00") }));
    const response = await b.push([
      b.remove("dishes", dishId, { at: at("09:00") }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      deletedAt: at("08:00"),
      ...NO_MENTION,
    });
  });

  it("writes of the same device, even on a stale version", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Tajine")));
    await a.sync();

    // Two gestures made offline: the second one does not know the version
    // the first one will receive.
    const response = await a.push([
      a.update("dishes", dishId, { name: "Tajine de poulet" }),
      a.update("dishes", dishId, { name: "Tajine de poulet aux olives" }),
    ]);

    expect(statuses(response)).toEqual(["applied", "applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Tajine de poulet aux olives",
      ...NO_MENTION,
    });
  });

  it("a field the other device sent without changing its value", async () => {
    const dishId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Pot-au-feu")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Poireaux"),
      ),
    );
    await bothSync();

    // A sends the label with the value it already has: only the position
    // is written, so B did not miss anything about the label.
    await a.apply(
      a.update("dishIngredients", ingredientId, {
        label: "Poireaux",
        position: 4,
      }),
    );
    const response = await b.push([
      b.update("dishIngredients", ingredientId, {
        label: "Blancs de poireaux",
      }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(
      await readRow(database, "dishIngredients", ingredientId),
    ).toMatchObject({
      label: "Blancs de poireaux",
      position: 4,
      ...NO_MENTION,
    });
    expect(
      await rowsWhere(database, "dishIngredients", "dishId", dishId),
    ).toHaveLength(1);
  });

  it("a field changed then put back to its value by the other device still counts as written", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Chili")));
    await bothSync();

    // The version of the row alone would not tell: the journal does.
    await a.apply(a.update("dishes", dishId, { name: "Chili con carne" }));
    await a.sync();
    await a.apply(a.update("dishes", dishId, { name: "Chili" }));
    const response = await b.push([
      b.update("dishes", dishId, { name: "Chili sin carne" }),
    ]);

    expect(statuses(response)).toEqual(["conflict"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Chili",
    });
  });

  it("deleting a dish after having received the ingredients the other added", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Paella")));
    await bothSync();

    await b.apply(
      b.create("dishIngredients", newId(), fields.ingredient(dishId, "Riz")),
    );
    // A has seen the ingredient of B: the deletion is made knowingly.
    await a.sync();
    const response = await a.push([a.remove("dishes", dishId)]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      deletedAt: at("10:00"),
      ...NO_MENTION,
    });
  });

  it("deleting a child of a dish the other device deleted", async () => {
    const dishId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Ratatouille")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Aubergines"),
      ),
    );
    await bothSync();

    await a.apply(a.remove("dishes", dishId));
    const response = await b.push([b.remove("dishIngredients", ingredientId)]);

    // Removing a line is not a wish to keep the dish.
    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      deletedAt: at("10:00"),
      ...NO_MENTION,
    });
  });
});

describe("one offline session produces one copy per row", () => {
  async function renamedByA(): Promise<{
    dishId: string;
    ingredientId: string;
  }> {
    const dishId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Blanquette")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Veau"),
      ),
    );
    await bothSync();
    await a.apply(
      a.update("dishIngredients", ingredientId, { label: "Veau fermier" }),
    );
    return { dishId, ingredientId };
  }

  it("the following mutations of the same push go to the copy", async () => {
    const { dishId, ingredientId } = await renamedByA();

    const first = b.update("dishIngredients", ingredientId, {
      label: "Épaule de veau",
    });
    const second = b.update("dishIngredients", ingredientId, { position: 4 });
    const third = b.update("dishIngredients", ingredientId, {
      label: "Épaule de veau désossée",
    });
    const response = await b.push([first, second, third]);

    const copyId = conflictCopyId(first.id);
    const conflict = { kind: "edit", table: "dishIngredients", rowId: copyId };
    expect(response.results).toEqual([
      { id: first.id, status: "conflict", conflict },
      { id: second.id, status: "conflict", conflict },
      { id: third.id, status: "conflict", conflict },
    ]);
    const lines = await rowsWhere(
      database,
      "dishIngredients",
      "dishId",
      dishId,
    );
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.id === ingredientId)).toMatchObject({
      label: "Veau fermier",
      position: 1,
    });
    expect(lines.find((line) => line.id === copyId)).toMatchObject({
      label: "Épaule de veau désossée",
      position: 4,
      conflictOf: ingredientId,
    });
  });

  it("also when the mutation set aside is sent again with them", async () => {
    const { dishId, ingredientId } = await renamedByA();

    const first = b.update("dishIngredients", ingredientId, {
      label: "Tendron de veau",
    });
    await b.push([first]);
    // The answer was lost: the device sends the first mutation again, with
    // one made in the meantime.
    const second = b.update("dishIngredients", ingredientId, { position: 7 });
    const response = await b.push([first, second]);

    expect(statuses(response)).toEqual(["conflict", "conflict"]);
    const lines = await rowsWhere(
      database,
      "dishIngredients",
      "dishId",
      dishId,
    );
    expect(lines).toHaveLength(2);
    expect(lines.find((line) => line.id === ingredientId)).toMatchObject({
      label: "Veau fermier",
      position: 1,
    });
    expect(
      lines.find((line) => line.id === conflictCopyId(first.id)),
    ).toMatchObject({ label: "Tendron de veau", position: 7 });
  });
});

/**
 * B's version is set aside in a copy, and the answer of the server is lost:
 * B goes on with its text, and sends both gestures once the other device has
 * dealt with the copy (ticket #185).
 */
describe("a gesture that follows a version set aside, its answer lost (ticket #185)", () => {
  type Values = Record<string, unknown>;

  /** A row both devices know, changed by A, then by B: B's is set aside. */
  async function setAside(
    table: TableName,
    rowId: string,
    created: Values,
    byA: Values,
    byB: Values,
  ) {
    await a.apply(a.create(table, rowId, created));
    await bothSync();
    await a.apply(a.update(table, rowId, byA));
    const first = b.update(table, rowId, byB);
    expect(statuses(await b.push([first]))).toEqual(["conflict"]);
    await a.sync();
    return { first, copyId: conflictCopyId(first.id) };
  }

  /** The versions of a row still to be sorted. */
  async function cards(table: TableName, rowId: string) {
    const copies = await rowsWhere(database, table, "conflictOf", rowId);
    return copies.filter(
      (row) => row.deletedAt === null && row.conflictKind === "edit",
    );
  }

  const storeIds = [newId(), newId(), newId()] as const;

  const inStore = (index: 0 | 1 | 2) => ({
    storeId: storeIds[index],
    storeOverridden: true,
  });

  /** Every table with a value settled by a copy that a screen can change. */
  const TEXTS: {
    table: TableName;
    column: string;
    row: () => Promise<{ id: string; fields: Values }>;
    values: [byA: Values, first: Values, second: Values];
  }[] = [
    ...(
      [
        ["categories", "label", async () => fields.category("Midi")],
        ["stores", "label", async () => fields.store("Marché")],
        ["dishes", "name", async () => fields.dish("Gratin")],
        [
          "dishIngredients",
          "label",
          async () => {
            const dishId = newId();
            await a.apply(a.create("dishes", dishId, fields.dish("Tarte")));
            return fields.ingredient(dishId, "Pommes");
          },
        ],
        [
          "mealNotes",
          "label",
          async () => fields.mealNote("2026-12-21", "dinner", "Restes"),
        ],
        ["shoppingItems", "label", async () => fields.manualItem("Sel")],
      ] as const
    ).map(([table, column, created]) => ({
      table,
      column,
      row: async () => ({ id: newId(), fields: await created() }),
      values: [
        { [column]: "Nom de A" },
        { [column]: "Premier nom de B" },
        { [column]: "Second nom de B" },
      ] as [Values, Values, Values],
    })),
    {
      table: "regularItems",
      column: "label",
      row: async () => ({
        id: regularItemId("cafe 185"),
        fields: fields.regularItem("Café 185"),
      }),
      values: [
        { label: "Nom de A" },
        { label: "Premier nom de B" },
        { label: "Second nom de B" },
      ],
    },
    {
      table: "mealRemarks",
      column: "label",
      row: async () => ({
        id: mealRemarkId("2027-03-01", "lunch", 0),
        fields: fields.mealRemark("2027-03-01", "lunch", "Note"),
      }),
      values: [
        { label: "Nom de A" },
        { label: "Premier nom de B" },
        { label: "Second nom de B" },
      ],
    },
    {
      table: "shoppingItems",
      column: "storeId",
      row: async () => {
        const { mealDishId, ingredientId } = await plannedDish("2027-03-02");
        return plannedItem(mealDishId, ingredientId, false, null);
      },
      values: [inStore(0), inStore(1), inStore(2)],
    },
    {
      table: "shoppingDishes",
      column: "storeId",
      row: async () => {
        const { mealDishId } = await plannedDish("2027-03-03");
        return shoppingDish(mealDishId, false, null);
      },
      values: [inStore(0), inStore(1), inStore(2)],
    },
  ];

  async function plannedDish(date: string) {
    const dishId = newId();
    const ingredientId = newId();
    const planned = mealDish(date, "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish("Soupe")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Courge"),
      ),
      a.create("mealDishes", planned.id, planned.fields),
    );
    return { mealDishId: planned.id, ingredientId };
  }

  beforeAll(async () => {
    const device = new TestDevice(database, ALICE, runtime.client);
    await device.apply(
      ...storeIds.map((id, index) =>
        device.create("stores", id, fields.store(`Magasin ${index}`)),
      ),
    );
  });

  it.each(TEXTS)(
    "$table, $column: A keeps its own version, B's next one is still to be sorted",
    async ({ table, column, row, values: [byA, byB, next] }) => {
      const { id, fields: created } = await row();
      const { first, copyId } = await setAside(table, id, created, byA, byB);
      await a.apply(a.remove(table, copyId));

      const second = b.update(table, id, next);
      const response = await b.push([first, second]);

      expect(statuses(response)).toEqual(["conflict", "conflict"]);
      expect(await readRow(database, table, id)).toMatchObject({
        [column]: byA[column],
        deletedAt: null,
      });
      expect(await cards(table, id)).toMatchObject([
        { [column]: next[column], conflictBy: BOB.userId },
      ]);
    },
  );

  const rename = (dishId: string, name: string) =>
    b.update("dishes", dishId, { name });

  const contestedDish = async () => {
    const dishId = newId();
    return {
      dishId,
      ...(await setAside(
        "dishes",
        dishId,
        fields.dish("Gratin"),
        { name: "Gratin de A" },
        { name: "Gratin de B" },
      )),
    };
  };

  it("A keeps the version of B: the next one is still to be sorted", async () => {
    const { dishId, first, copyId } = await contestedDish();
    await a.apply(
      a.update("dishes", dishId, { name: "Gratin de B" }),
      a.remove("dishes", copyId),
    );

    await b.push([first, rename(dishId, "Gratin de B, corrigé")]);

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Gratin de B",
    });
    expect(await cards("dishes", dishId)).toMatchObject([
      { name: "Gratin de B, corrigé" },
    ]);
  });

  it("A keeps both: the next one goes to the version of B", async () => {
    const { dishId, first, copyId } = await contestedDish();
    await a.apply(a.update("dishes", copyId, NO_MENTION));

    await b.push([first, rename(dishId, "Gratin de B, corrigé")]);

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Gratin de A",
    });
    expect(await readRow(database, "dishes", copyId)).toMatchObject({
      name: "Gratin de B, corrigé",
      deletedAt: null,
      ...NO_MENTION,
    });
  });

  it.each([
    ["sorted by keeping both", true],
    ["still to be sorted", false],
  ])(
    "A renames the copy, %s: neither name is overwritten",
    async (_, sorted) => {
      const { dishId, first, copyId } = await contestedDish();
      if (sorted) await a.apply(a.update("dishes", copyId, NO_MENTION));
      await a.apply(
        a.update("dishes", copyId, { name: "Autre gratin, dit A" }),
      );

      await b.push([first, rename(dishId, "Gratin de B, corrigé")]);

      expect(await readRow(database, "dishes", copyId)).toMatchObject({
        name: "Autre gratin, dit A",
        deletedAt: null,
      });
      expect(await cards("dishes", copyId)).toMatchObject([
        { name: "Gratin de B, corrigé" },
      ]);
    },
  );

  it("one card, however many gestures follow and answers are lost", async () => {
    const { dishId, first, copyId } = await contestedDish();
    await a.apply(a.remove("dishes", copyId));

    const second = rename(dishId, "Gratin de B, corrigé");
    await b.push([first, second]);
    await b.push([
      first,
      second,
      rename(dishId, "Gratin de B, encore corrigé"),
    ]);

    expect(await cards("dishes", dishId)).toMatchObject([
      { name: "Gratin de B, encore corrigé" },
    ]);
  });

  it("the next one arrives before A renames the copy: neither name is overwritten", async () => {
    const { dishId, first, copyId } = await contestedDish();
    const byA = a.update("dishes", copyId, { name: "Autre gratin, dit A" });
    await b.push([first, rename(dishId, "Gratin de B, corrigé")]);

    expect(statuses(await a.push([byA]))).toEqual(["conflict"]);
    expect(await cards("dishes", dishId)).toMatchObject([
      { id: copyId, name: "Gratin de B, corrigé" },
    ]);
    expect(await cards("dishes", copyId)).toMatchObject([
      { name: "Autre gratin, dit A", conflictBy: ALICE.userId },
    ]);
  });

  it("another field changed after A sorted: the whole version is to be sorted again", async () => {
    const { dishId, first, copyId } = await contestedDish();
    await a.apply(a.remove("dishes", copyId));

    await b.push([
      first,
      b.update("dishes", dishId, { recipeUrl: "https://example.test/gratin" }),
    ]);

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Gratin de A",
      recipeUrl: null,
    });
    expect(await cards("dishes", dishId)).toMatchObject([
      {
        id: copyId,
        name: "Gratin de B",
        recipeUrl: "https://example.test/gratin",
      },
    ]);
  });

  it.each(["A sorts first", "B checks first"] as const)(
    "known limit: checked by B, the check stays on the version to be sorted (%s)",
    async (order) => {
      const itemId = newId();
      const { first, copyId } = await setAside(
        "shoppingItems",
        itemId,
        fields.manualItem("Sel"),
        { label: "Sel de A" },
        { label: "Sel de B" },
      );
      const sorting = a.remove("shoppingItems", copyId);
      const check = b.update("shoppingItems", itemId, {
        checked: true,
        checkedAt: at("11:00"),
      });
      if (order === "A sorts first") await a.push([sorting]);
      await b.push([first, check]);
      if (order === "B checks first") await a.push([sorting]);

      expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
        label: "Sel de A",
        checked: false,
      });
      expect(await cards("shoppingItems", itemId)).toMatchObject([
        { label: "Sel de B", checked: true },
      ]);
    },
  );

  it("the next one arrives before A sorts: the copy stays to be sorted", async () => {
    const { dishId, first, copyId } = await contestedDish();
    const sorting = a.remove("dishes", copyId);
    await b.push([first, rename(dishId, "Gratin de B, corrigé")]);

    expect(statuses(await a.push([sorting]))).toEqual(["conflict"]);
    expect(await cards("dishes", dishId)).toMatchObject([
      { name: "Gratin de B, corrigé" },
    ]);
  });

  it.each(["A deletes first", "B changes first"] as const)(
    "A deletes the dish of an ingredient set aside: the dish is kept too (%s)",
    async (order) => {
      const dishId = newId();
      const ingredientId = newId();
      await a.apply(a.create("dishes", dishId, fields.dish("Tarte")));
      const { first } = await setAside(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Pommes"),
        { label: "Pommes de A" },
        { label: "Pommes de B" },
      );
      const deletion = a.remove("dishes", dishId);
      if (order === "A deletes first") await a.push([deletion]);
      await b.push([
        first,
        b.update("dishIngredients", ingredientId, { label: "Poires de B" }),
      ]);
      if (order === "B changes first") await a.push([deletion]);

      expect(await cards("dishIngredients", ingredientId)).toMatchObject([
        { label: "Poires de B" },
      ]);
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
      });
    },
  );

  it.each(["A sorts first", "B deletes first"] as const)(
    "B deletes the row, having received the version of A under its own: kept, flagged (%s)",
    async (order) => {
      const { dishId, first, copyId } = await contestedDish();
      // A read was running when B renamed: the row of A came in under the
      // name B had just given, the only one B saw.
      await b.sync();
      const sorting = a.remove("dishes", copyId);
      if (order === "A sorts first") await a.push([sorting]);
      await b.push([first, b.remove("dishes", dishId)]);
      if (order === "B deletes first") await a.push([sorting]);

      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        name: "Gratin de A",
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: BOB.userId,
      });
    },
  );
});

describe("sorting a conflict is an ordinary modification", () => {
  it("removes the mention of a copy to keep both versions", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Couscous")));
    await bothSync();
    await a.apply(a.update("dishes", dishId, { name: "Couscous royal" }));
    const rename = b.update("dishes", dishId, { name: "Couscous végétarien" });
    await b.push([rename]);
    const copyId = conflictCopyId(rename.id);
    await bothSync();

    const response = await a.push([
      a.update("dishes", copyId, {
        conflictOf: null,
        conflictKind: null,
        conflictBy: null,
        conflictAt: null,
      }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", copyId)).toMatchObject({
      name: "Couscous végétarien",
      deletedAt: null,
      ...NO_MENTION,
    });
  });

  it("deletes for good a row kept against a deletion", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Gaspacho")));
    await bothSync();
    await a.apply(a.remove("dishes", dishId));
    await b.push([b.update("dishes", dishId, { name: "Gaspacho andalou" })]);
    await bothSync();

    const response = await a.push([
      a.remove("dishes", dishId, { at: at("19:00") }),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      deletedAt: at("19:00"),
    });
  });

  it("refuses a mutation that tries to flag a row itself", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Bortsch")));
    await a.sync();

    const response = await a.push([
      a.update("dishes", dishId, {
        conflictKind: "delete",
        conflictBy: BOB.userId,
        conflictAt: at("10:00"),
      }),
    ]);

    expect(response.results[0]).toMatchObject({
      status: "rejected",
      reason: "invalid_fields",
    });
    expect(await readRow(database, "dishes", dishId)).toMatchObject(NO_MENTION);
  });
});

describe("settings of the household: each choice on its own, the last gesture wins (ticket #127)", () => {
  const SETTINGS = householdSettings(null, at("00:00")).id;

  beforeEach(async () => {
    // One row for the whole household: each case starts without it.
    await database.client.query("delete from household_settings");
  });

  /** A creation of the settings by this version: both choices, one empty. */
  const settings = (
    store: { id: string | null; at: string | null },
    plan: { length: number | null; at: string | null },
  ) => ({
    defaultStoreId: store.id,
    defaultStoreChosenAt: store.at,
    planLength: plan.length,
    planLengthChosenAt: plan.at,
  });
  const NO_STORE = { id: null, at: null };
  const NO_LENGTH = { length: null, at: null };

  async function store(): Promise<string> {
    const id = newId();
    await a.apply(a.create("stores", id, fields.store(`Marché ${id}`)));
    await bothSync();
    return id;
  }

  it.each(["A first", "B first"] as const)(
    "lengths chosen on both sides: the later gesture wins, whichever arrives first, without copy (%s)",
    async (order) => {
      const ofA = a.create(
        "householdSettings",
        SETTINGS,
        settings(NO_STORE, { length: 15, at: at("10:05") }),
        { at: at("10:05") },
      );
      const ofB = b.create(
        "householdSettings",
        SETTINGS,
        settings(NO_STORE, { length: 10, at: at("10:00") }),
        { at: at("10:00") },
      );
      const [first, second] =
        order === "A first"
          ? [
              [a, ofA],
              [b, ofB],
            ]
          : [
              [b, ofB],
              [a, ofA],
            ];

      await (first[0] as TestDevice).push([first[1] as typeof ofA]);
      const response = await (second[0] as TestDevice).push([
        second[1] as typeof ofA,
      ]);

      expect(statuses(response)).toEqual(["applied"]);
      const rows = await rowsWhere(
        database,
        "householdSettings",
        "id",
        SETTINGS,
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        planLength: 15,
        planLengthChosenAt: at("10:05"),
        ...NO_MENTION,
      });
    },
  );

  it("A chooses the store, B the length later: A arriving after keeps both", async () => {
    const market = await store();
    await a.apply(
      a.create(
        "householdSettings",
        SETTINGS,
        settings({ id: market, at: at("09:00") }, NO_LENGTH),
      ),
    );
    await bothSync();

    await b.apply(
      b.update(
        "householdSettings",
        SETTINGS,
        { planLength: 14, planLengthChosenAt: at("10:05") },
        { at: at("10:05") },
      ),
    );
    const response = await a.push([
      a.update(
        "householdSettings",
        SETTINGS,
        { defaultStoreId: null, defaultStoreChosenAt: at("10:00") },
        { at: at("10:00") },
      ),
    ]);

    // The store gesture is older than the length gesture, and wins all the
    // same: they are two choices, each against its own time.
    expect(statuses(response)).toEqual(["applied"]);
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      defaultStoreId: null,
      defaultStoreChosenAt: at("10:00"),
      planLength: 14,
      planLengthChosenAt: at("10:05"),
      ...NO_MENTION,
    });
  });

  it("a creation with both choices, made offline, against a later choice of one of them: each settled on its own", async () => {
    const market = await store();
    await b.apply(
      b.create(
        "householdSettings",
        SETTINGS,
        settings(NO_STORE, { length: 10, at: at("10:05") }),
        { at: at("10:05") },
      ),
    );

    // A device that never saw the row sets both, at 10:00.
    const response = await a.push([
      a.create(
        "householdSettings",
        SETTINGS,
        settings(
          { id: market, at: at("10:00") },
          { length: 15, at: at("10:00") },
        ),
        { at: at("10:00") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      defaultStoreId: market,
      defaultStoreChosenAt: at("10:00"),
      planLength: 10,
      planLengthChosenAt: at("10:05"),
      ...NO_MENTION,
    });
  });

  it("a creation that leaves a choice empty says nothing of it, even later than the row's", async () => {
    const market = await store();
    await b.apply(
      b.create(
        "householdSettings",
        SETTINGS,
        settings(NO_STORE, { length: 14, at: at("09:00") }),
        { at: at("09:00") },
      ),
    );

    const response = await a.push([
      a.create(
        "householdSettings",
        SETTINGS,
        settings({ id: market, at: at("10:00") }, NO_LENGTH),
        { at: at("10:00") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      defaultStoreId: market,
      planLength: 14,
      planLengthChosenAt: at("09:00"),
    });
  });

  it("a choice without its time takes that of the mutation, one in the future the clock of the server: never a choice without a time", async () => {
    // Created without the time of the length.
    await a.apply(
      a.create(
        "householdSettings",
        SETTINGS,
        { defaultStoreId: null, defaultStoreChosenAt: null, planLength: 10 },
        { at: at("10:20") },
      ),
    );
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({ planLength: 10, planLengthChosenAt: at("10:20") });
    await bothSync();

    // Changed without it: the time of the mutation, then compared as such.
    await b.apply(
      b.update(
        "householdSettings",
        SETTINGS,
        { planLength: 14 },
        { at: at("10:30") },
      ),
    );
    const older = await a.push([
      a.update(
        "householdSettings",
        SETTINGS,
        { planLength: 7, planLengthChosenAt: at("10:25") },
        { at: at("10:25") },
      ),
    ]);
    expect(statuses(older)).toEqual(["applied"]);
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({ planLength: 14, planLengthChosenAt: at("10:30") });

    // A time in the future is brought back to the clock of the server.
    await a.apply(
      a.update(
        "householdSettings",
        SETTINGS,
        { planLength: 15, planLengthChosenAt: "2099-01-01T00:00:00.000Z" },
        { at: "2099-01-01T00:00:00.000Z" },
      ),
    );
    expect(
      await readRow(database, "householdSettings", SETTINGS),
    ).toMatchObject({
      planLength: 15,
      planLengthChosenAt: SERVER_NOW.toISOString(),
      ...NO_MENTION,
    });
  });
});

describe("the order and « pas urgent » of the list: the last gesture wins (ticket #138)", () => {
  const ORDERS = ["A first", "B first"] as const;

  /** A store of its own for each case: its order starts empty. */
  async function newStore(): Promise<string> {
    const id = newId();
    await a.apply(a.create("stores", id, fields.store(`Magasin ${id}`)));
    await bothSync();
    return id;
  }

  const placeFields = (
    storeId: string | null,
    labelKey: string,
    position: number | null,
    chosenAt: string,
  ) => ({ storeId, labelKey, position, positionChosenAt: chosenAt });

  async function pushInOrder(
    order: (typeof ORDERS)[number],
    fromA: PushedMutation[],
    fromB: PushedMutation[],
  ) {
    const responses =
      order === "A first"
        ? [await a.push(fromA), await b.push(fromB)]
        : [await b.push(fromB), await a.push(fromA)];
    return responses.flatMap(statuses);
  }

  async function manualItem(label: string): Promise<string> {
    const id = newId();
    await a.apply(a.create("shoppingItems", id, fields.manualItem(label)));
    await bothSync();
    return id;
  }

  it.each(ORDERS)(
    "two people arrange the same store offline: each label takes its latest place, without copy (%s)",
    async (order) => {
      const storeId = await newStore();
      const [first, second] = ["article un", "article deux"];
      const place = (labelKey: string) => shoppingPlaceId(storeId, labelKey);

      const statusList = await pushInOrder(
        order,
        [
          a.create(
            "shoppingPlaces",
            place(first),
            placeFields(storeId, first, 1, at("10:00")),
            { at: at("10:00") },
          ),
          a.create(
            "shoppingPlaces",
            place(second),
            placeFields(storeId, second, 2, at("10:00")),
            { at: at("10:00") },
          ),
        ],
        [
          b.create(
            "shoppingPlaces",
            place(second),
            placeFields(storeId, second, 0.5, at("10:05")),
            { at: at("10:05") },
          ),
          b.create(
            "shoppingPlaces",
            place(first),
            placeFields(storeId, first, 3, at("09:55")),
            { at: at("09:55") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied", "applied", "applied"]);
      const rows = await rowsWhere(
        database,
        "shoppingPlaces",
        "storeId",
        storeId,
      );
      expect(rows).toHaveLength(2);
      expect(
        Object.fromEntries(
          rows.map((row) => [
            row.labelKey,
            [row.position, row.positionChosenAt],
          ]),
        ),
      ).toEqual({
        [first]: [1, at("10:00")],
        [second]: [0.5, at("10:05")],
      });
      for (const row of rows) expect(row).toMatchObject(NO_MENTION);
    },
  );

  it.each(ORDERS)(
    "one goes back to A to Z while the other arranges: what was arranged after it counts, what was before does not (%s)",
    async (order) => {
      const storeId = await newStore();
      const orderId = shoppingOrderId(storeId);
      const [before, after] = ["avant", "après"];

      const statusList = await pushInOrder(
        order,
        [
          a.create(
            "shoppingOrders",
            orderId,
            { storeId, resetAt: at("10:00"), resetChosenAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
        [
          b.create(
            "shoppingPlaces",
            shoppingPlaceId(storeId, before),
            placeFields(storeId, before, 1, at("09:55")),
            { at: at("09:55") },
          ),
          b.create(
            "shoppingPlaces",
            shoppingPlaceId(storeId, after),
            placeFields(storeId, after, 2, at("10:05")),
            { at: at("10:05") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied", "applied"]);
      const reset = await readRow(database, "shoppingOrders", orderId);
      expect(reset).toMatchObject({ resetAt: at("10:00"), ...NO_MENTION });
      const places = await rowsWhere(
        database,
        "shoppingPlaces",
        "storeId",
        storeId,
      );
      // The rows keep what was written; the reading leaves out the place of before.
      const counted = Object.fromEntries(
        places.map((row) => [
          row.labelKey,
          placeOf(
            row as unknown as ShoppingPlace,
            reset as unknown as ShoppingOrder,
          ),
        ]),
      );
      expect(counted).toEqual({ [before]: null, [after]: 2 });
    },
  );

  it.each(ORDERS)(
    "two go back to A to Z, or one undoes it: the latest gesture wins (%s)",
    async (order) => {
      const storeId = await newStore();
      const orderId = shoppingOrderId(storeId);
      await a.apply(
        a.create(
          "shoppingOrders",
          orderId,
          { storeId, resetAt: at("09:00"), resetChosenAt: at("09:00") },
          { at: at("09:00") },
        ),
      );
      await bothSync();

      const statusList = await pushInOrder(
        order,
        // « Annuler » of a reset: the time of before, chosen at 10:05.
        [
          a.update(
            "shoppingOrders",
            orderId,
            { resetAt: null, resetChosenAt: at("10:05") },
            { at: at("10:05") },
          ),
        ],
        [
          b.update(
            "shoppingOrders",
            orderId,
            { resetAt: at("10:00"), resetChosenAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      expect(await readRow(database, "shoppingOrders", orderId)).toMatchObject({
        resetAt: null,
        resetChosenAt: at("10:05"),
        ...NO_MENTION,
      });
    },
  );

  it.each(ORDERS)(
    "one arranges while the other sets the article « pas urgent »: both are kept (%s)",
    async (order) => {
      const storeId = await newStore();
      const label = `Moutarde ${newId()}`;
      const itemId = await manualItem(label);
      const labelKey = label.toLowerCase();

      const statusList = await pushInOrder(
        order,
        [
          a.create(
            "shoppingPlaces",
            shoppingPlaceId(storeId, labelKey),
            placeFields(storeId, labelKey, 1, at("10:00")),
            { at: at("10:00") },
          ),
        ],
        [
          b.update(
            "shoppingItems",
            itemId,
            { notUrgent: true, notUrgentAt: at("10:02") },
            { at: at("10:02") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
        notUrgent: true,
        notUrgentAt: at("10:02"),
        ...NO_MENTION,
      });
      expect(
        await readRow(
          database,
          "shoppingPlaces",
          shoppingPlaceId(storeId, labelKey),
        ),
      ).toMatchObject({ position: 1 });
    },
  );

  it.each(ORDERS)(
    "one checks while the other moves the article: both are kept, without copy (%s)",
    async (order) => {
      const storeId = await newStore();
      const label = `Lait ${newId()}`;
      const itemId = await manualItem(label);

      const statusList = await pushInOrder(
        order,
        [
          a.update(
            "shoppingItems",
            itemId,
            { checked: true, checkedAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
        [b.update("shoppingItems", itemId, { storeId }, { at: at("10:02") })],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const items = await rowsWhere(database, "shoppingItems", "label", label);
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ checked: true, storeId, ...NO_MENTION });
    },
  );

  it.each(ORDERS)(
    "one sets « pas urgent » while the other checks: both are kept, the latest gesture is read (%s)",
    async (order) => {
      const label = `Câpres ${newId()}`;
      const marked = await manualItem(label);
      const bought = await manualItem(`${label} bis`);

      const statusList = await pushInOrder(
        order,
        [
          a.update(
            "shoppingItems",
            marked,
            { notUrgent: true, notUrgentAt: at("10:00") },
            { at: at("10:00") },
          ),
          a.update(
            "shoppingItems",
            bought,
            { notUrgent: true, notUrgentAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
        [
          b.update(
            "shoppingItems",
            marked,
            { checked: true, checkedAt: at("09:55") },
            { at: at("09:55") },
          ),
          b.update(
            "shoppingItems",
            bought,
            { checked: true, checkedAt: at("10:05") },
            { at: at("10:05") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied", "applied", "applied"]);
      const markedRow = await readRow(database, "shoppingItems", marked);
      const boughtRow = await readRow(database, "shoppingItems", bought);
      expect(markedRow).toMatchObject({
        checked: true,
        notUrgent: true,
        ...NO_MENTION,
      });
      expect(boughtRow).toMatchObject({
        checked: true,
        notUrgent: true,
        ...NO_MENTION,
      });
      // Marked after the check: waits; checked after the mark: fallen.
      expect(isNotUrgent(markedRow as unknown as ShoppingItem)).toBe(true);
      expect(isNotUrgent(boughtRow as unknown as ShoppingItem)).toBe(false);
    },
  );

  it.each(ORDERS)(
    "marked again after it fell, against « Remettre à acheter » made before: the later mark wins (%s)",
    async (order) => {
      const itemId = await manualItem(`Câpres ${newId()}`);
      await a.apply(
        a.update(
          "shoppingItems",
          itemId,
          { notUrgent: true, notUrgentAt: at("09:00") },
          { at: at("09:00") },
        ),
      );
      await bothSync();

      const statusList = await pushInOrder(
        order,
        // A's row already holds true: the device sends the whole group.
        [
          a.update(
            "shoppingItems",
            itemId,
            { notUrgent: true, notUrgentAt: at("10:05") },
            { at: at("10:05") },
          ),
        ],
        [
          b.update(
            "shoppingItems",
            itemId,
            { notUrgent: false, notUrgentAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
        notUrgent: true,
        notUrgentAt: at("10:05"),
        ...NO_MENTION,
      });
    },
  );

  it.each(ORDERS)(
    "a place chosen again after A to Z, against an older place of the other: the later place wins (%s)",
    async (order) => {
      const storeId = await newStore();
      const labelKey = "article";
      const id = shoppingPlaceId(storeId, labelKey);
      await a.apply(
        a.create(
          "shoppingPlaces",
          id,
          placeFields(storeId, labelKey, 2, at("09:00")),
          { at: at("09:00") },
        ),
      );
      await bothSync();

      const statusList = await pushInOrder(
        order,
        [
          a.update(
            "shoppingPlaces",
            id,
            { position: 2, positionChosenAt: at("10:05") },
            { at: at("10:05") },
          ),
        ],
        [
          b.update(
            "shoppingPlaces",
            id,
            { position: 5, positionChosenAt: at("10:00") },
            { at: at("10:00") },
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      expect(await readRow(database, "shoppingPlaces", id)).toMatchObject({
        position: 2,
        positionChosenAt: at("10:05"),
      });
    },
  );

  it("never writes « pas urgent » without the time of its gesture", async () => {
    const dishId = newId();
    const ingredientId = newId();
    const meal = mealDish("2026-12-26", "lunch", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Ail"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    const item = plannedItem(meal.id, ingredientId, false, null);
    const untimed = { ...item.fields, notUrgent: true, notUrgentAt: null };

    // A new row: refused.
    const refused = await a.push([a.create("shoppingItems", item.id, untimed)]);
    expect(statuses(refused)).toEqual(["rejected"]);

    // An existing row: the group says nothing, the row keeps no mark.
    await b.apply(b.create("shoppingItems", item.id, item.fields));
    const response = await a.push([
      a.create("shoppingItems", item.id, untimed),
    ]);
    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "shoppingItems", item.id)).toMatchObject({
      notUrgent: null,
      notUrgentAt: null,
    });
  });

  it("brings back to the clock of the server the time a store went back to A to Z", async () => {
    const storeId = await newStore();
    const orderId = shoppingOrderId(storeId);
    const future = "2099-01-01T00:00:00.000Z";
    await a.apply(
      a.create(
        "shoppingOrders",
        orderId,
        { storeId, resetAt: future, resetChosenAt: future },
        { at: future },
      ),
    );
    expect(await readRow(database, "shoppingOrders", orderId)).toMatchObject({
      resetAt: SERVER_NOW.toISOString(),
      resetChosenAt: SERVER_NOW.toISOString(),
    });
    await a.apply(
      a.update(
        "shoppingOrders",
        orderId,
        { resetAt: future, resetChosenAt: future },
        { at: future },
      ),
    );
    expect(await readRow(database, "shoppingOrders", orderId)).toMatchObject({
      resetAt: SERVER_NOW.toISOString(),
    });
  });

  it("a copy kept aside after a conflict starts without « pas urgent », the row in place keeps it", async () => {
    const label = `Farine ${newId()}`;
    const itemId = await manualItem(label);
    await a.apply(
      a.update(
        "shoppingItems",
        itemId,
        { notUrgent: true, notUrgentAt: at("09:00") },
        { at: at("09:00") },
      ),
      a.update(
        "shoppingItems",
        itemId,
        { label: `${label} T55` },
        { at: at("09:05") },
      ),
    );

    const response = await b.push([
      b.update(
        "shoppingItems",
        itemId,
        { label: `${label} T65` },
        { at: at("10:00") },
      ),
    ]);

    expect(statuses(response)).toEqual(["conflict"]);
    const copy = await readRow(
      database,
      "shoppingItems",
      conflictCopyId(response.results[0].id),
    );
    expect(copy).toMatchObject({
      label: `${label} T65`,
      notUrgent: null,
      notUrgentAt: null,
      conflictOf: itemId,
      conflictKind: "edit",
    });
    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      label: `${label} T55`,
      notUrgent: true,
      notUrgentAt: at("09:00"),
      ...NO_MENTION,
    });
  });

  it("a copy of a creation keeps the columns the creation left out at their added-later value", async () => {
    const [byHand, elsewhere] = [await newStore(), await newStore()];
    const dishId = newId();
    const meal = mealDish("2026-12-27", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();
    // B moves the dish line to a store by hand first.
    const moved = shoppingDish(meal.id, false, null);
    await b.apply(
      b.create("shoppingDishes", moved.id, {
        ...moved.fields,
        storeId: byHand,
        storeOverridden: true,
      }),
    );

    // A, a device of before, moves it elsewhere: its creation has no
    // `storeOverridden`, which takes its added-later value (false).
    const { storeOverridden, ...ofBefore } = moved.fields;
    expect(storeOverridden).toBe(false);
    const response = await a.push([
      a.create(
        "shoppingDishes",
        moved.id,
        { ...ofBefore, storeId: elsewhere },
        { at: at("10:05") },
      ),
    ]);

    expect(statuses(response)).toEqual(["conflict"]);
    const copy = await readRow(
      database,
      "shoppingDishes",
      conflictCopyId(response.results[0].id),
    );
    // A's version, not the `storeOverridden` of the row in place.
    expect(copy).toMatchObject({ storeId: elsewhere, storeOverridden: false });
    expect(await readRow(database, "shoppingDishes", moved.id)).toMatchObject({
      storeId: byHand,
      storeOverridden: true,
      ...NO_MENTION,
    });
  });

  it("a later gesture of the same push sets « pas urgent » on the copy", async () => {
    const label = `Sucre ${newId()}`;
    const itemId = await manualItem(label);
    await a.apply(
      a.update(
        "shoppingItems",
        itemId,
        { label: `${label} roux` },
        { at: at("09:05") },
      ),
    );

    const response = await b.push([
      b.update(
        "shoppingItems",
        itemId,
        { label: `${label} blanc` },
        { at: at("10:00") },
      ),
      b.update(
        "shoppingItems",
        itemId,
        { notUrgent: true, notUrgentAt: at("10:01") },
        { at: at("10:01") },
      ),
    ]);

    expect(statuses(response)).toEqual(["conflict", "conflict"]);
    const copy = await readRow(
      database,
      "shoppingItems",
      conflictCopyId(response.results[0].id),
    );
    expect(copy).toMatchObject({ notUrgent: true, notUrgentAt: at("10:01") });
    expect(await readRow(database, "shoppingItems", itemId)).toMatchObject({
      notUrgent: null,
    });
  });

  describe("a device of before creates the state by checking, an up-to-date one by « pas urgent »", () => {
    async function planned() {
      const dishId = newId();
      const ingredientId = newId();
      const meal = mealDish("2026-12-24", "lunch", dishId);
      await a.apply(
        a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
        a.create(
          "dishIngredients",
          ingredientId,
          fields.ingredient(dishId, "Câpres"),
        ),
        a.create("mealDishes", meal.id, meal.fields),
      );
      await bothSync();
      return { meal, ingredientId };
    }

    it.each(ORDERS)(
      "the mark is not erased, nor the check (%s)",
      async (order) => {
        const { meal, ingredientId } = await planned();
        // A, of before: its creation has no « pas urgent » columns.
        const checkedByA = plannedItem(
          meal.id,
          ingredientId,
          true,
          at("10:00"),
        );
        // B, up to date: the article not checked, marked at 10:05.
        const markedByB = plannedItem(meal.id, ingredientId, false, null);

        const statusList = await pushInOrder(
          order,
          [
            a.create("shoppingItems", checkedByA.id, checkedByA.fields, {
              at: at("10:00"),
            }),
          ],
          [
            b.create(
              "shoppingItems",
              markedByB.id,
              {
                ...markedByB.fields,
                notUrgent: true,
                notUrgentAt: at("10:05"),
              },
              { at: at("10:05") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "applied"]);
        const items = await rowsWhere(
          database,
          "shoppingItems",
          "mealDishId",
          meal.id,
        );
        expect(items).toHaveLength(1);
        expect(items[0]).toMatchObject({
          checked: true,
          checkedAt: at("10:00"),
          notUrgent: true,
          notUrgentAt: at("10:05"),
          ...NO_MENTION,
        });
      },
    );
  });

  describe("a creation in the start state says nothing of the store (ticket #148)", () => {
    type Line = {
      table: "shoppingItems" | "shoppingDishes";
      id: string;
      /** A creation as the engine sends it, unchecked, in the start state. */
      start: Record<string, unknown>;
    };

    /** A planned ingredient never touched: no state row yet. */
    async function ingredientLine(): Promise<Line> {
      const dishId = newId();
      const ingredientId = newId();
      const meal = mealDish("2026-12-24", "lunch", dishId);
      await a.apply(
        a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
        a.create(
          "dishIngredients",
          ingredientId,
          fields.ingredient(dishId, "Câpres"),
        ),
        a.create("mealDishes", meal.id, meal.fields),
      );
      await bothSync();
      const line = plannedItem(meal.id, ingredientId, false, null);
      return { table: "shoppingItems", id: line.id, start: line.fields };
    }

    /**
     * A planned dish without ingredient never touched. Its creations are
     * sent as `toPushed` does: without `storeOverridden` left at false.
     */
    async function dishLine(): Promise<Line> {
      const dishId = newId();
      const meal = mealDish("2026-12-24", "dinner", dishId);
      await a.apply(
        a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
        a.create("mealDishes", meal.id, meal.fields),
      );
      await bothSync();
      const line = shoppingDish(meal.id, false, null);
      const { storeOverridden, ...sent } = line.fields;
      expect(storeOverridden).toBe(false);
      return { table: "shoppingDishes", id: line.id, start: sent };
    }

    const LINES = [
      ["a planned ingredient", ingredientLine],
      ["a dish without ingredient", dishLine],
    ] as const;
    const CASES = LINES.flatMap(([name, make]) =>
      ORDERS.map((order) => [name, order, make] as const),
    );

    const rowsOf = (line: Line) =>
      rowsWhere(database, line.table, "id", line.id).then(async (rows) => [
        ...rows,
        ...(await rowsWhere(database, line.table, "conflictOf", line.id)),
      ]);

    /** The row in place and the copy set aside, with their stores. */
    async function expectOriginalAndCopy(
      line: Line,
      kept: Record<string, unknown>,
      aside: Record<string, unknown>,
    ) {
      const rows = await rowsOf(line);
      expect(rows).toHaveLength(2);
      expect(rows.find((row) => row.id === line.id)).toMatchObject({
        ...kept,
        ...NO_MENTION,
      });
      expect(rows.find((row) => row.id !== line.id)).toMatchObject({
        ...aside,
        conflictOf: line.id,
        conflictKind: "edit",
      });
    }

    it.each(CASES)(
      "%s never touched, checked by A and moved by B: both kept, without copy (%s)",
      async (_, order, make) => {
        const line = await make();
        const storeId = await newStore();

        const statusList = await pushInOrder(
          order,
          [
            a.create(
              line.table,
              line.id,
              { ...line.start, checked: true, checkedAt: at("10:00") },
              { at: at("10:00") },
            ),
          ],
          [
            b.create(
              line.table,
              line.id,
              { ...line.start, storeId, storeOverridden: true },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "applied"]);
        const rows = await rowsOf(line);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          checked: true,
          checkedAt: at("10:00"),
          storeId,
          storeOverridden: true,
          ...NO_MENTION,
        });
      },
    );

    it.each(CASES)(
      "%s never touched, marked « pas urgent » by A and moved by B: both kept, without copy (%s)",
      async (_, order, make) => {
        const line = await make();
        const storeId = await newStore();

        const statusList = await pushInOrder(
          order,
          [
            a.create(
              line.table,
              line.id,
              { ...line.start, notUrgent: true, notUrgentAt: at("10:00") },
              { at: at("10:00") },
            ),
          ],
          [
            b.create(
              line.table,
              line.id,
              { ...line.start, storeId, storeOverridden: true },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "applied"]);
        const rows = await rowsOf(line);
        expect(rows).toHaveLength(1);
        expect(rows[0]).toMatchObject({
          checked: false,
          notUrgent: true,
          notUrgentAt: at("10:00"),
          storeId,
          storeOverridden: true,
          ...NO_MENTION,
        });
      },
    );

    it.each(CASES)(
      "%s never touched, moved to two stores: still a copy to sort (%s)",
      async (_, order, make) => {
        const line = await make();
        const [byA, byB] = [await newStore(), await newStore()];

        const statusList = await pushInOrder(
          order,
          [
            a.create(
              line.table,
              line.id,
              { ...line.start, storeId: byA, storeOverridden: true },
              { at: at("10:00") },
            ),
          ],
          [
            b.create(
              line.table,
              line.id,
              { ...line.start, storeId: byB, storeOverridden: true },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "conflict"]);
        const [first, second] = order === "A first" ? [byA, byB] : [byB, byA];
        const rows = await rowsOf(line);
        expect(rows).toHaveLength(2);
        expect(rows.find((row) => row.id === line.id)).toMatchObject({
          storeId: first,
          ...NO_MENTION,
        });
        expect(rows.find((row) => row.id !== line.id)).toMatchObject({
          storeId: second,
          conflictOf: line.id,
          conflictKind: "edit",
        });
      },
    );

    it.each(CASES)(
      "%s never touched, put in « Sans magasin » by hand by A and moved elsewhere by B: a conflict, not the start state (%s)",
      async (_, order, make) => {
        const line = await make();
        const storeId = await newStore();

        const statusList = await pushInOrder(
          order,
          [
            a.create(
              line.table,
              line.id,
              { ...line.start, storeId: null, storeOverridden: true },
              { at: at("10:00") },
            ),
          ],
          [
            b.create(
              line.table,
              line.id,
              { ...line.start, storeId, storeOverridden: true },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "conflict"]);
        const byHand = { storeId: null, storeOverridden: true };
        const moved = { storeId, storeOverridden: true };
        const [kept, aside] =
          order === "A first" ? [byHand, moved] : [moved, byHand];
        await expectOriginalAndCopy(line, kept, aside);
      },
    );

    it.each(CASES)(
      "%s never touched, moved by B then put back where it goes as usual, against a move by A: still a conflict (%s)",
      async (_, order, make) => {
        const line = await make();
        const [byA, byB] = [await newStore(), await newStore()];

        const statusList = await pushInOrder(
          order,
          [
            a.create(
              line.table,
              line.id,
              { ...line.start, storeId: byA, storeOverridden: true },
              { at: at("10:00") },
            ),
          ],
          [
            b.create(
              line.table,
              line.id,
              { ...line.start, storeId: byB, storeOverridden: true },
              { at: at("10:01") },
            ),
            // Back: a modification, which is a gesture, not a creation.
            b.update(
              line.table,
              line.id,
              { storeId: null, storeOverridden: false },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(
          order === "A first"
            ? ["applied", "conflict", "conflict"]
            : ["applied", "applied", "conflict"],
        );
        const back = { storeId: null, storeOverridden: false };
        const moved = { storeId: byA, storeOverridden: true };
        // The move back follows B's version, set aside or not.
        const [kept, aside] =
          order === "A first" ? [moved, back] : [back, moved];
        await expectOriginalAndCopy(line, kept, aside);
      },
    );

    it.each(CASES)(
      "%s: putting it back where it goes as usual is a write of the store, which a stale move contests (%s)",
      async (_, order, make) => {
        const line = await make();
        const [before, byA] = [await newStore(), await newStore()];
        // Moved once, and seen by both.
        await b.apply(
          b.create(line.table, line.id, {
            ...line.start,
            storeId: before,
            storeOverridden: true,
          }),
        );
        await bothSync();

        const statusList = await pushInOrder(
          order,
          [
            a.update(
              line.table,
              line.id,
              { storeId: byA, storeOverridden: true },
              { at: at("10:00") },
            ),
          ],
          [
            b.update(
              line.table,
              line.id,
              { storeId: null, storeOverridden: false },
              { at: at("10:02") },
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "conflict"]);
        const back = { storeId: null, storeOverridden: false };
        const moved = { storeId: byA, storeOverridden: true };
        const [kept, aside] =
          order === "A first" ? [moved, back] : [back, moved];
        await expectOriginalAndCopy(line, kept, aside);
      },
    );

    it.each(LINES)(
      "%s: « Sans magasin » chosen by hand by a creation on a moved row is journalled whole, and a stale move contests it",
      async (_, make) => {
        const line = await make();
        const [first, byA] = [await newStore(), await newStore()];
        await b.apply(
          b.create(line.table, line.id, {
            ...line.start,
            storeId: first,
            storeOverridden: true,
          }),
        );
        await bothSync();
        // B creates the row again, in « Sans magasin » by hand: only
        // `storeId` changes, `storeOverridden` is already true.
        await b.apply(
          b.create(
            line.table,
            line.id,
            { ...line.start, storeId: null, storeOverridden: true },
            { at: at("10:00") },
          ),
        );

        const response = await a.push([
          a.update(
            line.table,
            line.id,
            { storeId: byA, storeOverridden: true },
            { at: at("10:02") },
          ),
        ]);

        expect(statuses(response)).toEqual(["conflict"]);
        await expectOriginalAndCopy(
          line,
          { storeId: null, storeOverridden: true },
          { storeId: byA, storeOverridden: true },
        );
      },
    );
  });
});

describe("an article of the menu taken out of the list: the last gesture wins (ticket #159)", () => {
  const ORDERS = ["A first", "B first"] as const;

  type Line = {
    table: "shoppingItems" | "shoppingDishes";
    id: string;
    dishId: string;
    mealDishRowId: string;
    /** A creation as the engine sends it, in the start state. */
    start: Record<string, unknown>;
  };

  /** A planned ingredient never touched: no state row yet. */
  async function ingredientLine(): Promise<Line> {
    const dishId = newId();
    const ingredientId = newId();
    const meal = mealDish("2026-12-24", "lunch", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Câpres"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();
    const line = plannedItem(meal.id, ingredientId, false, null);
    return {
      table: "shoppingItems",
      id: line.id,
      dishId,
      mealDishRowId: meal.id,
      start: line.fields,
    };
  }

  /** A planned dish without ingredient never touched, sent as `toPushed` does. */
  async function dishLine(): Promise<Line> {
    const dishId = newId();
    const meal = mealDish("2026-12-24", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Plat ${newId()}`)),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await bothSync();
    const line = shoppingDish(meal.id, false, null);
    const { storeOverridden, ...sent } = line.fields;
    expect(storeOverridden).toBe(false);
    return {
      table: "shoppingDishes",
      id: line.id,
      dishId,
      mealDishRowId: meal.id,
      start: sent,
    };
  }

  /** The same line, already checked by A at 09:00 and seen by both. */
  async function touched(make: () => Promise<Line>): Promise<Line> {
    const line = await make();
    await a.apply(
      a.create(
        line.table,
        line.id,
        { ...line.start, checked: true, checkedAt: at("09:00") },
        { at: at("09:00") },
      ),
    );
    await bothSync();
    return line;
  }

  const LINES = [
    ["a planned ingredient", ingredientLine],
    ["a dish without ingredient", dishLine],
  ] as const;
  /** Every kind of line, never touched and touched, in both orders. */
  const CASES = LINES.flatMap(([name, make]) =>
    (["never touched", "touched"] as const).flatMap((history) =>
      ORDERS.map(
        (order) =>
          [
            `${name} ${history}`,
            order,
            () => (history === "touched" ? touched(make) : make()),
            history,
          ] as const,
      ),
    ),
  );

  async function pushInOrder(
    order: (typeof ORDERS)[number],
    fromA: PushedMutation[],
    fromB: PushedMutation[],
  ) {
    const responses =
      order === "A first"
        ? [await a.push(fromA), await b.push(fromB)]
        : [await b.push(fromB), await a.push(fromA)];
    return responses.flatMap(statuses);
  }

  /** A gesture on the line: a creation if never touched, else a modification. */
  function gesture(
    device: TestDevice,
    line: Line,
    history: "never touched" | "touched",
    changes: Record<string, unknown>,
    time: string,
  ): PushedMutation {
    return history === "never touched"
      ? device.create(
          line.table,
          line.id,
          { ...line.start, ...changes },
          {
            at: at(time),
          },
        )
      : device.update(line.table, line.id, changes, { at: at(time) });
  }
  const removal = (time: string) => ({ removed: true, removedAt: at(time) });

  /** The one row of the line, without a copy nor a mention. */
  async function onlyRow(line: Line) {
    const rows = [
      ...(await rowsWhere(database, line.table, "id", line.id)),
      ...(await rowsWhere(database, line.table, "conflictOf", line.id)),
    ];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject(NO_MENTION);
    return rows[0] as ShoppingItem;
  }

  it.each(CASES)(
    "%s: taken out by A, then checked or unchecked by B later: both kept, it is back (%s)",
    async (_, order, make, history) => {
      const line = await make();
      const check = { checked: history === "touched" ? false : true };

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:00"), "10:00")],
        [
          gesture(
            b,
            line,
            history,
            { ...check, checkedAt: at("10:02") },
            "10:02",
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const row = await onlyRow(line);
      expect(row).toMatchObject({
        ...check,
        checkedAt: at("10:02"),
        removed: true,
        removedAt: at("10:00"),
      });
      expect(isRemoved(row)).toBe(false);
    },
  );

  it.each(CASES)(
    "%s: checked or unchecked by B, then taken out by A later: taken out (%s)",
    async (_, order, make, history) => {
      const line = await make();
      const check = { checked: history === "touched" ? false : true };

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:02"), "10:02")],
        [
          gesture(
            b,
            line,
            history,
            { ...check, checkedAt: at("10:00") },
            "10:00",
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const row = await onlyRow(line);
      expect(row).toMatchObject({
        ...check,
        removed: true,
        removedAt: at("10:02"),
      });
      expect(isRemoved(row)).toBe(true);
    },
  );

  it.each(CASES)(
    "%s: taken out by A against « pas urgent » by B: the latest wins, both kept (%s)",
    async (_, order, make, history) => {
      for (const [removedAt, markedAt, out] of [
        ["10:00", "10:02", false],
        ["10:02", "10:00", true],
      ] as const) {
        const line = await make();

        const statusList = await pushInOrder(
          order,
          [gesture(a, line, history, removal(removedAt), removedAt)],
          [
            gesture(
              b,
              line,
              history,
              { notUrgent: true, notUrgentAt: at(markedAt) },
              markedAt,
            ),
          ],
        );

        expect(statusList).toEqual(["applied", "applied"]);
        const row = await onlyRow(line);
        expect(row).toMatchObject({
          removed: true,
          removedAt: at(removedAt),
          notUrgent: true,
          notUrgentAt: at(markedAt),
        });
        expect(isRemoved(row), `${removedAt} against ${markedAt}`).toBe(out);
      }
    },
  );

  it.each(CASES)(
    "%s: taken out by A, moved by B: both kept, it stays out, with the store of B for the day it comes back (%s)",
    async (_, order, make, history) => {
      const line = await make();
      const storeId = newId();
      await a.apply(a.create("stores", storeId, fields.store("Marché")));
      await bothSync();

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:00"), "10:00")],
        [
          gesture(
            b,
            line,
            history,
            { storeId, storeOverridden: true },
            "10:02",
          ),
        ],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const row = await onlyRow(line);
      expect(row).toMatchObject({
        storeId,
        storeOverridden: true,
        removed: true,
        removedAt: at("10:00"),
      });
      expect(isRemoved(row)).toBe(true);
    },
  );

  it.each(CASES)(
    "%s: taken out on both: taken out, at the latest time (%s)",
    async (_, order, make, history) => {
      const line = await make();

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:00"), "10:00")],
        [gesture(b, line, history, removal("10:02"), "10:02")],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const row = await onlyRow(line);
      expect(row).toMatchObject({ removed: true, removedAt: at("10:02") });
    },
  );

  it.each(CASES)(
    "%s: « Annuler » of A after a check of B made meanwhile: both gestures kept, it is back checked (%s)",
    async (_, order, make, history) => {
      const line = await make();
      await a.apply(gesture(a, line, history, removal("10:00"), "10:00"));
      // B had not seen it: it checks the article it still shows.
      const checkedByB = gesture(
        b,
        line,
        history,
        { checked: true, checkedAt: at("10:02") },
        "10:02",
      );
      await a.sync();

      const statusList = await pushInOrder(
        order,
        [
          a.update(
            line.table,
            line.id,
            { removed: false, removedAt: at("10:05") },
            { at: at("10:05") },
          ),
        ],
        [checkedByB],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      const row = await onlyRow(line);
      expect(row).toMatchObject({
        checked: true,
        checkedAt: at("10:02"),
        removed: false,
        removedAt: at("10:05"),
      });
      expect(isRemoved(row)).toBe(false);
    },
  );

  it.each(CASES)(
    "%s: taken out by A while B takes the dish out of the meal: nothing comes back, the meal stays out (%s)",
    async (_, order, make, history) => {
      const line = await make();

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:00"), "10:00")],
        [b.remove("mealDishes", line.mealDishRowId, { at: at("10:02") })],
      );

      expect(statusList).toEqual(["applied", "applied"]);
      // The state is not a child of the meal: the mark, like a check, does
      // not bring it back (no `ownedBy`, `reviveParent` does nothing).
      expect(
        await readRow(database, "mealDishes", line.mealDishRowId),
      ).toMatchObject({ deletedAt: expect.any(String), ...NO_MENTION });
      expect(await onlyRow(line)).toMatchObject({ removed: true });
    },
  );

  it.each(CASES)(
    "%s: taken out by A while B deletes the dish: nothing comes back, the dish stays deleted (%s)",
    async (_, order, make, history) => {
      const line = await make();

      const statusList = await pushInOrder(
        order,
        [gesture(a, line, history, removal("10:00"), "10:00")],
        [
          b.remove("mealDishes", line.mealDishRowId, { at: at("10:02") }),
          b.remove("dishes", line.dishId, { at: at("10:02") }),
        ],
      );

      expect(statusList).toEqual(["applied", "applied", "applied"]);
      for (const [table, id] of [
        ["mealDishes", line.mealDishRowId],
        ["dishes", line.dishId],
      ] as const) {
        expect(await readRow(database, table, id), table).toMatchObject({
          deletedAt: expect.any(String),
          ...NO_MENTION,
        });
      }
      expect(await onlyRow(line)).toMatchObject({ removed: true });
    },
  );

  describe("a device of before, that does not know the mark, checks the article", () => {
    const BEFORE = LINES.flatMap(([name, make]) =>
      ORDERS.map((order) => [name, order, make] as const),
    );

    it.each(BEFORE)(
      "%s: after the removal, it is back on the other device; before it, the removal wins (%s)",
      async (_, order, make) => {
        for (const [checkedAt, out] of [
          ["10:02", false],
          ["09:58", true],
        ] as const) {
          const line = await make();
          // B, of before: a creation without the columns of the mark.
          const statusList = await pushInOrder(
            order,
            [
              a.create(
                line.table,
                line.id,
                { ...line.start, ...removal("10:00") },
                { at: at("10:00") },
              ),
            ],
            [
              b.create(
                line.table,
                line.id,
                { ...line.start, checked: true, checkedAt: at(checkedAt) },
                { at: at(checkedAt) },
              ),
            ],
          );

          expect(statusList).toEqual(["applied", "applied"]);
          const row = await onlyRow(line);
          expect(row).toMatchObject({
            checked: true,
            checkedAt: at(checkedAt),
            removed: true,
            removedAt: at("10:00"),
          });
          expect(isRemoved(row), `checked at ${checkedAt}`).toBe(out);
        }
      },
    );
  });
});

describe("the regular items (ticket #164)", () => {
  let market: string;
  let bakery: string;

  beforeEach(async () => {
    market = newId();
    bakery = newId();
    await a.apply(
      a.create("stores", market, fields.store("Marché")),
      a.create("stores", bakery, fields.store("Boulangerie", 2)),
    );
    await bothSync();
  });

  const read = (id: string) => readRow(database, "regularItems", id);
  const copiesOf = (id: string) =>
    rowsWhere(database, "regularItems", "conflictOf", id);

  /** A regular item both devices have received. */
  async function shared(label = "Lait"): Promise<string> {
    const id = newId();
    await a.apply(
      a.create("regularItems", id, fields.regularItem(label, market)),
    );
    await bothSync();
    return id;
  }

  /** The gestures of A and of B, offline, A reaching the server first or last. */
  type Order = "A first" | "B first";
  const ORDERS: Order[] = ["A first", "B first"];
  async function pushBoth(
    order: Order,
    ofA: PushedMutation[],
    ofB: PushedMutation[],
  ) {
    const responses =
      order === "A first"
        ? [await a.push(ofA), await b.push(ofB)]
        : [await b.push(ofB), await a.push(ofA)];
    return { first: responses[0], second: responses[1] };
  }

  describe.each(ORDERS)("%s", (order) => {
    const winner = order === "A first" ? BOB : ALICE;

    it("renamed differently on both sides: the second version goes to a copy", async () => {
      const id = await shared();
      const { first, second } = await pushBoth(
        order,
        [a.update("regularItems", id, { label: "Lait entier" })],
        [b.update("regularItems", id, { label: "Lait de soja" })],
      );
      const labels = ["Lait entier", "Lait de soja"];
      const [inPlace, aside] =
        order === "A first" ? labels : [...labels].reverse();
      expect(statuses(first)).toEqual(["applied"]);
      expect(statuses(second)).toEqual(["conflict"]);
      expect(await read(id)).toMatchObject({ label: inPlace, ...NO_MENTION });
      expect(await copiesOf(id)).toMatchObject([
        { label: aside, conflictKind: "edit", conflictBy: winner.userId },
      ]);
    });

    it("given two stores: the second version goes to a copy", async () => {
      const id = await shared();
      await pushBoth(
        order,
        [a.update("regularItems", id, { storeId: bakery })],
        [b.update("regularItems", id, { storeId: null })],
      );
      const [inPlace, aside] =
        order === "A first" ? [bakery, null] : [null, bakery];
      expect(await read(id)).toMatchObject({ storeId: inPlace });
      expect(await copiesOf(id)).toMatchObject([
        { label: "Lait", storeId: aside },
      ]);
    });

    it("renamed by one, given another store by the other: both are kept", async () => {
      const id = await shared();
      const { second } = await pushBoth(
        order,
        [a.update("regularItems", id, { label: "Lait entier" })],
        [b.update("regularItems", id, { storeId: bakery })],
      );
      expect(statuses(second)).toEqual(["applied"]);
      expect(await read(id)).toMatchObject({
        label: "Lait entier",
        storeId: bakery,
        ...NO_MENTION,
      });
      expect(await copiesOf(id)).toEqual([]);
    });

    it("moved on both sides: the latest gesture wins, without a copy", async () => {
      const id = await shared();
      const { first, second } = await pushBoth(
        order,
        [
          a.update("regularItems", id, {
            position: 5,
            positionChosenAt: at("11:00"),
          }),
        ],
        [
          b.update("regularItems", id, {
            position: 7,
            positionChosenAt: at("12:00"),
          }),
        ],
      );
      expect([...statuses(first), ...statuses(second)]).toEqual([
        "applied",
        "applied",
      ]);
      expect(await read(id)).toMatchObject({
        position: 7,
        positionChosenAt: at("12:00"),
        ...NO_MENTION,
      });
      expect(await copiesOf(id)).toEqual([]);
    });

    it("moved by one, renamed and given a store by the other: everything is kept", async () => {
      const id = await shared();
      await pushBoth(
        order,
        [
          a.update("regularItems", id, {
            position: 5,
            positionChosenAt: at("11:00"),
          }),
        ],
        [
          b.update("regularItems", id, {
            label: "Lait entier",
            storeId: bakery,
          }),
        ],
      );
      expect(await read(id)).toMatchObject({
        label: "Lait entier",
        storeId: bakery,
        position: 5,
        ...NO_MENTION,
      });
    });

    it.each([
      ["renamed", { label: "Lait entier" }],
      ["given a store", { storeId: null }],
      ["moved", { position: 5, positionChosenAt: at("11:00") }],
    ])(
      "deleted by A, %s by B: it stays, with the deletion to sort",
      async (_gesture, changes) => {
        const id = await shared();
        const { second } = await pushBoth(
          order,
          [a.remove("regularItems", id)],
          [b.update("regularItems", id, changes)],
        );
        expect(statuses(second)).toEqual(["conflict"]);
        expect(await read(id)).toMatchObject({
          ...changes,
          deletedAt: null,
          conflictOf: null,
          conflictKind: "delete",
          conflictBy: ALICE.userId,
        });
        expect(await copiesOf(id)).toEqual([]);
      },
    );

    it("deleted on both sides: deleted, nothing to sort", async () => {
      const id = await shared();
      await pushBoth(
        order,
        [a.remove("regularItems", id)],
        [b.remove("regularItems", id)],
      );
      const row = (await read(id))!;
      expect(row.deletedAt).not.toBeNull();
      expect(row).toMatchObject(NO_MENTION);
    });

    it("its store deleted by A, chosen for it by B: it keeps the choice, nothing to sort", async () => {
      const id = await shared();
      const { first, second } = await pushBoth(
        order,
        [a.remove("stores", bakery)],
        [b.update("regularItems", id, { storeId: bakery })],
      );
      expect([...statuses(first), ...statuses(second)]).toEqual([
        "applied",
        "applied",
      ]);
      expect(await read(id)).toMatchObject({ storeId: bakery, ...NO_MENTION });
      expect((await readRow(database, "stores", bakery))!.deletedAt).not.toBe(
        null,
      );
    });

    // One name per order: the identifier comes from it, in one database.
    const name = (label: string) => {
      const own = `${label} ${order}`;
      return { label: own, id: regularItemId(own) };
    };

    it("created under one name on both sides, with one store: one article, at the latest place", async () => {
      const { label, id } = name("Beurre");
      const { first, second } = await pushBoth(
        order,
        [
          a.create(
            "regularItems",
            id,
            fields.regularItem(label, market, 3, at("09:00")),
          ),
        ],
        [
          b.create(
            "regularItems",
            id,
            fields.regularItem(label, market, 6, at("10:00")),
          ),
        ],
      );
      expect([...statuses(first), ...statuses(second)]).toEqual([
        "applied",
        "applied",
      ]);
      expect(await read(id)).toMatchObject({
        storeId: market,
        position: 6,
        ...NO_MENTION,
      });
      expect(await copiesOf(id)).toEqual([]);
    });

    it("created under one name on both sides, with two stores: one article, and a copy to sort", async () => {
      const { label, id } = name("Sel");
      await pushBoth(
        order,
        [a.create("regularItems", id, fields.regularItem(label, market))],
        [b.create("regularItems", id, fields.regularItem(label, bakery))],
      );
      const [inPlace, aside] =
        order === "A first" ? [market, bakery] : [bakery, market];
      expect(await read(id)).toMatchObject({ storeId: inPlace });
      expect(await copiesOf(id)).toMatchObject([{ label, storeId: aside }]);
    });

    it("created under one name on both sides, its case differing: one article, and a copy to sort", async () => {
      const { label, id } = name("riz");
      const upper = label.replace("riz", "Riz");
      await pushBoth(
        order,
        [a.create("regularItems", id, fields.regularItem(label, market))],
        [b.create("regularItems", id, fields.regularItem(upper, market))],
      );
      const [inPlace, aside] =
        order === "A first" ? [label, upper] : [upper, label];
      expect(await read(id)).toMatchObject({ label: inPlace });
      expect(await copiesOf(id)).toMatchObject([{ label: aside }]);
    });

    it("put back by B after its own deletion, deleted by A at the same moment: it stays, with the store and the place of B, the deletion to sort", async () => {
      const id = await shared();
      const { second } = await pushBoth(
        order,
        [a.remove("regularItems", id, { at: at("11:00") })],
        [
          b.remove("regularItems", id, { at: at("10:00") }),
          // As the store writes it: the deleted row is on the device.
          b.update("regularItems", id, {
            storeId: bakery,
            position: 9,
            positionChosenAt: at("10:05"),
            deletedAt: null,
          }),
        ],
      );
      expect(statuses(second)).toContain("conflict");
      expect(await read(id)).toMatchObject({
        storeId: bakery,
        position: 9,
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
      });
      expect(await copiesOf(id)).toEqual([]);
    });
  });

  describe("a creation that reaches a deleted row", () => {
    it("known as deleted, put back later: the store and the place given, nothing to sort", async () => {
      const id = await shared();
      await a.apply(a.remove("regularItems", id));
      await bothSync();
      await b.apply(
        b.update("regularItems", id, {
          storeId: bakery,
          position: 9,
          positionChosenAt: at("12:00"),
          deletedAt: null,
        }),
      );
      expect(await read(id)).toMatchObject({
        storeId: bakery,
        position: 9,
        deletedAt: null,
        ...NO_MENTION,
      });
    });

    it("put back on both sides with two stores: the second one goes to a copy", async () => {
      const id = await shared();
      await a.apply(a.remove("regularItems", id));
      await bothSync();
      await a.apply(
        a.update("regularItems", id, { storeId: bakery, deletedAt: null }),
      );
      const response = await b.push([
        b.update("regularItems", id, { storeId: null, deletedAt: null }),
      ]);
      expect(statuses(response)).toEqual(["conflict"]);
      expect(await read(id)).toMatchObject({
        storeId: bakery,
        deletedAt: null,
      });
      expect(await copiesOf(id)).toMatchObject([{ storeId: null }]);
    });

    /** A creates it; B, offline, creates it too without knowing. */
    async function createdByBoth(
      label: string,
      storeOfB: string,
      placedByBAt: string,
    ) {
      const id = regularItemId(label);
      await a.apply(
        a.create(
          "regularItems",
          id,
          fields.regularItem(label, market, 3, at("09:00")),
        ),
      );
      await a.sync();
      return {
        id,
        creation: b.create(
          "regularItems",
          id,
          fields.regularItem(label, storeOfB, 6, placedByBAt),
        ),
        deletion: a.remove("regularItems", id, { at: at("11:00") }),
      };
    }

    it("deleted by A first: it comes back with the store and the place of B, the deletion to sort", async () => {
      const { id, creation, deletion } = await createdByBoth(
        "poivre",
        bakery,
        at("10:00"),
      );
      await a.apply(deletion);
      const response = await b.push([creation]);
      expect(response.results).toMatchObject([
        {
          status: "conflict",
          conflict: { kind: "delete", table: "regularItems", rowId: id },
        },
      ]);
      expect(await read(id)).toMatchObject({
        storeId: bakery,
        position: 6,
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: ALICE.userId,
      });
      expect(await copiesOf(id)).toEqual([]);
    });

    it("deleted by A first, placed by A after B: the store of B, the latest place", async () => {
      const { id, creation, deletion } = await createdByBoth(
        "curry",
        bakery,
        at("08:00"),
      );
      await a.apply(deletion);
      await b.push([creation]);
      expect(await read(id)).toMatchObject({
        storeId: bakery,
        position: 3,
        positionChosenAt: at("09:00"),
        deletedAt: null,
      });
    });

    it("B first, with the same store: the deletion of A finds the place of B, and is kept to sort", async () => {
      const { id, creation, deletion } = await createdByBoth(
        "cumin",
        market,
        at("10:00"),
      );
      await b.apply(creation);
      expect(statuses(await a.push([deletion]))).toEqual(["conflict"]);
      expect(await read(id)).toMatchObject({
        storeId: market,
        position: 6,
        deletedAt: null,
        conflictKind: "delete",
      });
    });

    it("B first, with another store: the article of A is deleted, the version of B stays, to sort", async () => {
      const { id, creation, deletion } = await createdByBoth(
        "thym",
        bakery,
        at("10:00"),
      );
      expect(statuses(await b.push([creation]))).toEqual(["conflict"]);
      await a.apply(deletion);
      expect((await read(id))!.deletedAt).not.toBeNull();
      expect(await copiesOf(id)).toMatchObject([
        { storeId: bakery, deletedAt: null, conflictBy: BOB.userId },
      ]);
    });

    it("known limit: B first, with the same store and an older place, writes nothing: the deletion of A applies", async () => {
      const { id, creation, deletion } = await createdByBoth(
        "origan",
        market,
        at("08:00"),
      );
      await b.apply(creation);
      await a.apply(deletion);
      expect((await read(id))!.deletedAt).not.toBeNull();
    });
  });

  it("created by A under a name B's article had before its rename: the version of A goes to a copy", async () => {
    const id = regularItemId("crème");
    await b.apply(
      b.create("regularItems", id, fields.regularItem("Crème", market)),
      b.update("regularItems", id, { label: "Crème épaisse" }),
    );
    const response = await a.push([
      a.create("regularItems", id, fields.regularItem("Crème", market)),
    ]);
    expect(statuses(response)).toEqual(["conflict"]);
    expect(await read(id)).toMatchObject({ label: "Crème épaisse" });
    expect(await copiesOf(id)).toMatchObject([{ label: "Crème" }]);
  });

  it("known limit: moved after a rename set aside in a copy, the move goes with the copy", async () => {
    const id = await shared();
    await a.apply(a.update("regularItems", id, { label: "Lait entier" }));
    const place = { position: 5, positionChosenAt: at("11:00") };
    await b.push([
      b.update("regularItems", id, { label: "Lait de soja" }),
      b.update("regularItems", id, place),
    ]);
    expect(await read(id)).toMatchObject({ label: "Lait entier", position: 1 });
    expect(await copiesOf(id)).toMatchObject([
      { label: "Lait de soja", ...place },
    ]);
  });

  it("known limit: put back in the store it had here, moved to another by who deleted it: it keeps the other", async () => {
    const id = await shared();
    await a.apply(
      a.update("regularItems", id, { storeId: bakery }),
      a.remove("regularItems", id),
    );
    // The store says nothing of a value that did not change on the device.
    await b.push([
      b.remove("regularItems", id),
      b.update("regularItems", id, { deletedAt: null }),
    ]);
    expect(await read(id)).toMatchObject({
      storeId: bakery,
      deletedAt: null,
      conflictKind: "delete",
    });
  });

  it("refuses an article without a name or without the time of its place", async () => {
    const response = await a.push([
      a.create("regularItems", newId(), fields.regularItem("  ")),
      a.create("regularItems", newId(), {
        ...fields.regularItem("Lait"),
        positionChosenAt: null,
      }),
    ]);
    expect(statuses(response)).toEqual(["rejected", "rejected"]);
  });
});

describe("the note of a meal (ticket #179)", () => {
  let day = 0;
  let meal: [date: string, slot: "lunch" | "dinner"];
  let id: string;

  // A meal of its own for each test: its identifier comes from the meal.
  beforeEach(() => {
    day += 1;
    meal = [`2027-03-${String(day).padStart(2, "0")}`, "dinner"];
    id = mealRemarkId(...meal);
  });

  const write = (device: TestDevice, label: string) =>
    device.create("mealRemarks", id, fields.mealRemark(...meal, label));
  const change = (device: TestDevice, label: string) =>
    device.update("mealRemarks", id, { label });
  const takeOut = (device: TestDevice) =>
    device.remove("mealRemarks", id, { at: at("12:05") });
  /** What the store sends when a note taken out is written again. */
  const writeAgain = (device: TestDevice, label: string) =>
    device.update("mealRemarks", id, { deletedAt: null, label });

  /** A note both devices have received. */
  async function shared(label = "4 personnes") {
    await a.apply(write(a, label));
    await bothSync();
  }

  /** The rows of the note as [label, live, mention, author of the mention]. */
  async function state() {
    const rows = [
      (await readRow(database, "mealRemarks", id))!,
      ...(await rowsWhere(database, "mealRemarks", "conflictOf", id)),
    ];
    return rows.map((row) => {
      expect([row.date, row.slot]).toEqual(meal);
      return [
        row.label,
        row.deletedAt === null,
        row.conflictKind,
        row.conflictBy === ALICE.userId
          ? "A"
          : row.conflictBy === BOB.userId
            ? "B"
            : null,
      ];
    });
  }

  /** Each device pushes its gestures, made without knowing the other's. */
  async function push(
    order: "A first" | "B first",
    ofA: PushedMutation[],
    ofB: PushedMutation[],
  ) {
    if (order === "A first") {
      return [statuses(await a.push(ofA)), statuses(await b.push(ofB))];
    }
    return [statuses(await b.push(ofB)), statuses(await a.push(ofA))];
  }

  describe.each(["A first", "B first"] as const)("%s", (order) => {
    const [first, second] =
      order === "A first" ? (["A", "B"] as const) : (["B", "A"] as const);
    const label = { A: "6 personnes", B: "8 personnes" };

    it("written on both sides: the first stays in place, the other is set aside", async () => {
      expect(
        await push(order, [write(a, label.A)], [write(b, label.B)]),
      ).toEqual([["applied"], ["conflict"]]);
      expect(await state()).toEqual([
        [label[first], true, null, null],
        [label[second], true, "edit", second],
      ]);
    });

    it("written on both sides with one text: one note, nothing to sort", async () => {
      expect(
        await push(order, [write(a, "6 personnes")], [write(b, "6 personnes")]),
      ).toEqual([["applied"], ["applied"]]);
      expect(await state()).toEqual([["6 personnes", true, null, null]]);
    });

    it("changed on both sides: the first stays in place, the other is set aside", async () => {
      await shared();
      expect(
        await push(order, [change(a, label.A)], [change(b, label.B)]),
      ).toEqual([["applied"], ["conflict"]]);
      expect(await state()).toEqual([
        [label[first], true, null, null],
        [label[second], true, "edit", second],
      ]);
    });

    it("changed on both sides to one text: one note, nothing to sort", async () => {
      await shared();
      expect(
        await push(
          order,
          [change(a, "6 personnes")],
          [change(b, "6 personnes")],
        ),
      ).toEqual([["applied"], ["applied"]]);
      expect(await state()).toEqual([["6 personnes", true, null, null]]);
    });

    it("taken out by A, changed by B: kept as changed, flagged in the name of A", async () => {
      await shared();
      expect(await push(order, [takeOut(a)], [change(b, label.B)])).toEqual([
        ["applied"],
        ["conflict"],
      ]);
      expect(await state()).toEqual([[label.B, true, "delete", "A"]]);
    });

    it("taken out on both sides: gone, nothing to sort", async () => {
      await shared();
      expect(await push(order, [takeOut(a)], [takeOut(b)])).toEqual([
        ["applied"],
        ["applied"],
      ]);
      expect(await state()).toEqual([["4 personnes", false, null, null]]);
    });

    it("known limit: taken out then put back by A, changed by B: kept as changed, with a card too many when B comes first", async () => {
      await shared();
      await push(
        order,
        [takeOut(a), a.update("mealRemarks", id, { deletedAt: null })],
        [change(b, label.B)],
      );
      expect(await state()).toEqual([
        order === "A first"
          ? [label.B, true, null, null]
          : [label.B, true, "delete", "A"],
      ]);
    });

    it("known limit: taken out then written again by A, changed by B: both texts kept, with a card too many when B comes first", async () => {
      await shared();
      await push(
        order,
        [takeOut(a), writeAgain(a, label.A)],
        [change(b, label.B)],
      );
      expect(await state()).toEqual(
        order === "A first"
          ? [
              [label.A, true, null, null],
              [label.B, true, "edit", "B"],
            ]
          : [
              [label.B, true, "delete", "A"],
              [label.A, true, "edit", "A"],
            ],
      );
    });

    it("known limit: written then taken out by A, written by B: that of B stays, with one card, or two when B comes first", async () => {
      await push(order, [write(a, label.A), takeOut(a)], [write(b, label.B)]);
      expect(await state()).toEqual([
        [label.B, true, "delete", "A"],
        ...(order === "A first" ? [] : [[label.A, true, "edit", "A"]]),
      ]);
    });
  });

  it("written again after both know it was taken out: the same row, nothing to sort", async () => {
    await shared();
    await a.apply(takeOut(a));
    await bothSync();
    await b.apply(writeAgain(b, "8 personnes"));
    expect(await state()).toEqual([["8 personnes", true, null, null]]);
  });

  it("is accepted in a meal its identifier does not say (#180 moves it)", async () => {
    await a.apply(
      a.create(
        "mealRemarks",
        id,
        fields.mealRemark("2027-04-01", "lunch", "6 personnes"),
      ),
    );
    expect(await readRow(database, "mealRemarks", id)).toMatchObject({
      date: "2027-04-01",
      slot: "lunch",
    });
  });
});

describe.each([
  ["mealNotes", fields.mealNote],
  ["mealRemarks", fields.mealRemark],
] as const)(
  "a text of %s moved to another meal (ticket #180)",
  (table, make) => {
    const HOME = ["2026-12-24", "dinner"] as const;
    const place = (date: string, slot: "lunch" | "dinner") => ({ date, slot });

    async function text(): Promise<string> {
      const id = newId();
      await a.apply(a.create(table, id, make(...HOME, "Restes")));
      await bothSync();
      return id;
    }
    const copiesOf = async (id: string) =>
      (await rowsWhere(database, table, "conflictOf", id)).filter(
        (row) => row.deletedAt === null,
      );

    // The day and the slot are one value: changed on both sides, they never
    // mix into a meal nobody chose.
    it.each([
      [
        "the slot on one side, the day on the other",
        place("2026-12-24", "lunch"),
        place("2026-12-25", "dinner"),
      ],
      [
        "the same new day, two slots",
        place("2026-12-25", "dinner"),
        place("2026-12-25", "lunch"),
      ],
      [
        "two days and two slots",
        place("2026-12-25", "dinner"),
        place("2026-12-26", "lunch"),
      ],
    ])("to two meals: each version whole (%s)", async (_, one, other) => {
      for (const [first, second] of [
        [one, other],
        [other, one],
      ]) {
        const id = await text();
        await a.apply(a.update(table, id, first));
        const response = await b.push([b.update(table, id, second)]);

        expect(statuses(response)).toEqual(["conflict"]);
        expect(await readRow(database, table, id)).toMatchObject({
          ...first,
          ...NO_MENTION,
        });
        expect(await copiesOf(id)).toMatchObject([
          { ...second, label: "Restes", conflictKind: "edit" },
        ]);
      }
    });

    it("to the same meal on both sides: nothing to sort", async () => {
      const id = await text();
      const there = place("2026-12-25", "lunch");
      await a.apply(a.update(table, id, there));
      await b.apply(b.update(table, id, there));
      expect(await readRow(database, table, id)).toMatchObject({
        ...there,
        ...NO_MENTION,
      });
      expect(await copiesOf(id)).toEqual([]);
    });

    it("while the other corrects it: moved and corrected, in both orders", async () => {
      const there = place("2026-12-25", "dinner");
      for (const order of ["A first", "B first"]) {
        const id = await text();
        const moved = a.update(table, id, there);
        const corrected = b.update(table, id, { label: "Restaurant" });
        if (order === "A first") {
          await a.apply(moved);
          await b.apply(corrected);
        } else {
          await b.apply(corrected);
          await a.apply(moved);
        }
        expect(await readRow(database, table, id)).toMatchObject({
          ...there,
          label: "Restaurant",
          ...NO_MENTION,
        });
      }
    });

    it("while the other takes it out: kept in its new meal, flagged, in both orders", async () => {
      const there = place("2026-12-25", "dinner");
      for (const order of ["A first", "B first"]) {
        const id = await text();
        const moved = a.update(table, id, there);
        const removed = b.remove(table, id);
        if (order === "A first") {
          await a.apply(moved);
          await b.push([removed]);
        } else {
          await b.apply(removed);
          await a.push([moved]);
        }
        expect(await readRow(database, table, id)).toMatchObject({
          ...there,
          deletedAt: null,
          conflictKind: "delete",
          conflictBy: BOB.userId,
        });
      }
    });

    it("a version set aside for its text follows, one set aside for its meal does not", async () => {
      const there = place("2026-12-26", "lunch");
      // Corrected on both sides: the copy is in the same meal.
      const id = await text();
      await a.apply(a.update(table, id, { label: "Restaurant" }));
      await b.push([b.update(table, id, { label: "Pizzeria" })]);
      // A has not received the copy: it moves the text it knows.
      const response = await a.push([a.update(table, id, there)]);
      expect(statuses(response)).toEqual(["applied"]);
      const [copy] = await copiesOf(id);
      expect(copy).toMatchObject({ ...there, label: "Pizzeria" });
      // The device that moves it learns it at once.
      expect(response.rows[table]!.map((row) => row.id).sort()).toEqual(
        [id, copy.id].sort(),
      );

      // Moved on both sides: the meal is what is to be sorted.
      const other = await text();
      await a.apply(a.update(table, other, place("2026-12-25", "dinner")));
      await b.push([b.update(table, other, place("2026-12-27", "dinner"))]);
      await a.apply(a.update(table, other, there));
      expect(await copiesOf(other)).toMatchObject([
        { ...place("2026-12-27", "dinner"), conflictKind: "edit" },
      ]);
    });
  },
);

describe("a dish moved while its articles are used elsewhere (ticket #180)", () => {
  const ORDERS = ["A first", "B first"] as const;
  type StateTable = "shoppingItems" | "shoppingDishes";

  interface Moved {
    table: StateTable;
    /** The rows of the dish: in its meal, where A moves it, and further. */
    from: ReturnType<typeof mealDish>;
    to: ReturnType<typeof mealDish>;
    next: ReturnType<typeof mealDish>;
    /** The state of the article for a row of the dish. */
    state: (
      mealDishRowId: string,
      changes?: Record<string, unknown>,
    ) => { id: string; fields: Record<string, unknown> };
    market: string;
    grocer: string;
  }

  async function planned(table: StateTable): Promise<Moved> {
    const dishId = newId();
    const ingredientId = newId();
    const [market, grocer] = [newId(), newId()];
    const from = mealDish("2026-12-24", "dinner", dishId);
    await a.apply(
      a.create("stores", market, fields.store("Marché")),
      a.create("stores", grocer, fields.store("Primeur")),
      a.create("dishes", dishId, fields.dish(`Plat ${dishId}`)),
      a.create("mealDishes", from.id, from.fields),
    );
    if (table === "shoppingItems") {
      await a.apply(
        a.create(
          "dishIngredients",
          ingredientId,
          fields.ingredient(dishId, "Câpres"),
        ),
      );
    }
    await bothSync();
    return {
      table,
      from,
      to: mealDish("2026-12-25", "dinner", dishId),
      next: mealDish("2026-12-26", "lunch", dishId),
      state: (mealDishRowId, changes = {}) => {
        const line =
          table === "shoppingItems"
            ? plannedItem(mealDishRowId, ingredientId, false, null)
            : shoppingDish(mealDishRowId, false, null);
        return { id: line.id, fields: { ...line.fields, ...changes } };
      },
      market,
      grocer,
    };
  }

  const LEFT_OUT = Symbol("left out");

  /** The move as the device sends it, with the state it knew. */
  function move(
    { table, from, to, state }: Moved,
    known: Record<string, unknown> | null,
    movedTo: unknown = to.id,
  ): PushedMutation[] {
    const copied = state(to.id, known ?? {});
    return [
      a.create("mealDishes", to.id, to.fields),
      ...(known === null ? [] : [a.create(table, copied.id, copied.fields)]),
      {
        ...a.remove("mealDishes", from.id),
        ...(movedTo === LEFT_OUT ? {} : { movedTo: movedTo as string }),
      },
    ];
  }

  const CASES = (["shoppingItems", "shoppingDishes"] as const).flatMap(
    (table) => ORDERS.map((order) => [table, order] as const),
  );

  async function inOrder(
    order: (typeof ORDERS)[number],
    fromA: PushedMutation[],
    fromB: PushedMutation[],
  ) {
    const responses =
      order === "A first"
        ? [await a.push(fromA), await b.push(fromB)]
        : [await b.push(fromB), await a.push(fromA)];
    return responses.flatMap(statuses);
  }

  describe.each(CASES)("%s, %s", (table, order) => {
    const read = (id: string) => readRow(database, table, id);

    it.each([
      ["checked", { checked: true, checkedAt: at("09:30") }],
      ["« pas urgent »", { notUrgent: true, notUrgentAt: at("09:30") }],
      ["taken out of the list", { removed: true, removedAt: at("09:30") }],
    ])("never touched, %s: the gesture follows", async (_, gesture) => {
      const moved = await planned(table);
      const line = moved.state(moved.from.id, gesture);
      expect(
        await inOrder(order, move(moved, null), [
          b.create(table, line.id, line.fields),
        ]),
      ).toEqual(["applied", "applied", "applied"]);

      expect(await read(moved.state(moved.to.id).id)).toMatchObject({
        ...gesture,
        mealDishId: moved.to.id,
        storeOverridden: false,
        ...NO_MENTION,
      });
    });

    it("already touched: the latest gesture wins, whichever arrives first", async () => {
      const moved = await planned(table);
      const known = { checked: true, checkedAt: at("09:00") };
      const line = moved.state(moved.from.id, known);
      await a.apply(a.create(table, line.id, line.fields));
      await bothSync();

      expect(
        await inOrder(order, move(moved, known), [
          b.update(table, line.id, { checked: false, checkedAt: at("09:30") }),
          b.update(table, line.id, {
            notUrgent: true,
            notUrgentAt: at("09:31"),
          }),
        ]),
      ).toEqual(Array(5).fill("applied"));

      expect(await read(moved.state(moved.to.id).id)).toMatchObject({
        checked: false,
        checkedAt: at("09:30"),
        notUrgent: true,
        notUrgentAt: at("09:31"),
        ...NO_MENTION,
      });
    });

    it("moved to another store: the store follows, and what the move carried is no gesture against it", async () => {
      const moved = await planned(table);
      const known = { storeId: moved.market, storeOverridden: true };
      const line = moved.state(moved.from.id, known);
      await a.apply(a.create(table, line.id, line.fields));
      await bothSync();

      expect(
        await inOrder(order, move(moved, known), [
          b.update(table, line.id, { storeId: moved.grocer }),
        ]),
      ).toEqual(Array(4).fill("applied"));

      expect(await read(moved.state(moved.to.id).id)).toMatchObject({
        storeId: moved.grocer,
        storeOverridden: true,
        ...NO_MENTION,
      });
    });

    it("moved twice in a row: it follows to the end", async () => {
      const moved = await planned(table);
      const line = moved.state(moved.from.id, {
        checked: true,
        checkedAt: at("09:30"),
      });
      await inOrder(
        order,
        [
          ...move(moved, null),
          a.create("mealDishes", moved.next.id, moved.next.fields),
          {
            ...a.remove("mealDishes", moved.to.id),
            movedTo: moved.next.id,
          },
        ],
        [b.create(table, line.id, line.fields)],
      );
      expect(await read(moved.state(moved.next.id).id)).toMatchObject({
        checked: true,
        checkedAt: at("09:30"),
      });
    });

    it("moved then back by « Annuler »: the gesture is on the first meal", async () => {
      const moved = await planned(table);
      const line = moved.state(moved.from.id, {
        checked: true,
        checkedAt: at("09:30"),
      });
      expect(
        await inOrder(
          order,
          [
            ...move(moved, null),
            a.update("mealDishes", moved.from.id, { deletedAt: null }),
            { ...a.remove("mealDishes", moved.to.id), movedTo: moved.from.id },
          ],
          [b.create(table, line.id, line.fields)],
        ),
      ).toEqual(Array(5).fill("applied"));
      expect(await read(line.id)).toMatchObject({
        checked: true,
        checkedAt: at("09:30"),
      });
      expect(
        await readRow(database, "mealDishes", moved.from.id),
      ).toMatchObject({ deletedAt: null, ...NO_MENTION });
    });

    // What a device says of a move is checked: whatever does not hold is
    // left out, the push goes on, and the deletion is an ordinary one.
    it.each([
      ["left out", () => LEFT_OUT],
      ["not an identifier", () => "nowhere"],
      ["not a text", () => 42],
      ["a row that does not exist", () => newId()],
      ["the row itself", (moved: Moved) => moved.from.id],
      [
        "another dish",
        async () => {
          const dishId = newId();
          const meal = mealDish("2026-12-25", "dinner", dishId);
          await a.apply(
            a.create("dishes", dishId, fields.dish(`Autre ${dishId}`)),
            a.create("mealDishes", meal.id, meal.fields),
          );
          return meal.id;
        },
      ],
    ])("a destination that does not hold: %s", async (_, destination) => {
      const moved = await planned(table);
      const line = moved.state(moved.from.id, {
        checked: true,
        checkedAt: at("09:30"),
      });
      const movedTo = await destination(moved);
      expect(
        await inOrder(order, move(moved, null, movedTo), [
          b.create(table, line.id, line.fields),
        ]),
      ).toEqual(["applied", "applied", "applied"]);

      // As without the ticket: the gesture stays on the first meal.
      expect(await read(line.id)).toMatchObject({ checked: true });
      expect(await read(moved.state(moved.to.id).id)).toBeUndefined();
      expect(
        await readRow(database, "mealDishes", moved.from.id),
      ).toMatchObject({ deletedAt: at("10:00") });
    });
  });

  it("known by the device, the move no longer redirects what it writes on the first meal", async () => {
    const moved = await planned("shoppingItems");
    await a.apply(...move(moved, null));
    await bothSync();
    const line = moved.state(moved.from.id, {
      checked: true,
      checkedAt: at("10:30"),
    });
    await b.apply(b.create("shoppingItems", line.id, line.fields));
    expect(await readRow(database, "shoppingItems", line.id)).toMatchObject({
      checked: true,
    });
    expect(
      await readRow(database, "shoppingItems", moved.state(moved.to.id).id),
    ).toBeUndefined();
  });

  it("a gesture that cannot hold is refused alone, and the rest of the push goes on", async () => {
    const moved = await planned("shoppingItems");
    await a.apply(...move(moved, null));
    const line = moved.state(moved.from.id, {
      storeId: newId(),
      storeOverridden: true,
    });
    const text = newId();
    const response = await b.push([
      b.create("shoppingItems", line.id, line.fields),
      b.create(
        "mealNotes",
        text,
        fields.mealNote("2026-12-27", "lunch", "Restes"),
      ),
    ]);
    expect(statuses(response)).toEqual(["rejected", "applied"]);
    expect(await readRow(database, "shoppingItems", line.id)).toBeUndefined();
    expect(
      await readRow(database, "shoppingItems", moved.state(moved.to.id).id),
    ).toBeUndefined();
    expect(await readRow(database, "mealNotes", text)).toMatchObject({
      label: "Restes",
    });
  });

  // The last move is read once in a push, and compared with what the device
  // knew at each gesture.
  it.each(["the older gesture first", "the older gesture last"])(
    "gestures made before and after receiving the move, in one push: only the first follows (%s)",
    async (order) => {
      const moved = await planned("shoppingItems");
      const other = await planned("shoppingItems");
      const late = moved.state(moved.from.id, {
        checked: true,
        checkedAt: at("09:30"),
      });
      const before = b.create("shoppingItems", late.id, late.fields);
      await a.apply(...move(moved, null), ...move(other, null));
      await b.sync();
      const known = other.state(other.from.id, {
        checked: true,
        checkedAt: at("10:30"),
      });
      const after = b.create("shoppingItems", known.id, known.fields);
      expect(before.knownVersion).toBeLessThan(after.knownVersion);

      await b.apply(
        ...(order === "the older gesture first"
          ? [before, after]
          : [after, before]),
      );

      const read = (id: string) => readRow(database, "shoppingItems", id);
      expect(await read(moved.state(moved.to.id).id)).toMatchObject({
        checked: true,
        checkedAt: at("09:30"),
      });
      expect(await read(known.id)).toMatchObject({ checked: true });
      expect(await read(other.state(other.to.id).id)).toBeUndefined();
    },
  );

  it("a move earlier in the same push counts, even after a first gesture of the list", async () => {
    const moved = await planned("shoppingItems");
    const other = await planned("shoppingItems");
    const first = other.state(other.from.id, {
      checked: true,
      checkedAt: at("09:00"),
    });
    const line = moved.state(moved.from.id, {
      checked: true,
      checkedAt: at("10:30"),
    });
    await a.apply(
      a.create("shoppingItems", first.id, first.fields),
      ...move(moved, null),
      // On the first meal again: a conflict sorted there after the move.
      a.create("shoppingItems", line.id, line.fields),
    );
    expect(
      await readRow(database, "shoppingItems", moved.state(moved.to.id).id),
    ).toMatchObject({ checked: true, checkedAt: at("10:30") });
  });

  it("a push received twice carries the gestures once", async () => {
    const moved = await planned("shoppingItems");
    const line = moved.state(moved.from.id, {
      checked: true,
      checkedAt: at("09:30"),
    });
    await b.apply(b.create("shoppingItems", line.id, line.fields));
    const push = move(moved, null);
    const first = await a.push(push);
    const carried = await readRow(
      database,
      "shoppingItems",
      moved.state(moved.to.id).id,
    );
    expect(await a.push(push)).toMatchObject({ results: first.results });
    expect(await readRow(database, "shoppingItems", carried!.id)).toEqual(
      carried,
    );
  });

  it("two stores chosen, one after the move and one without having received it: to be sorted, on the new meal", async () => {
    const moved = await planned("shoppingItems");
    await a.apply(...move(moved, null));
    await a.sync();
    const there = moved.state(moved.to.id, {
      storeId: moved.market,
      storeOverridden: true,
    });
    await a.apply(
      a.create("shoppingItems", there.id, there.fields, { at: at("10:30") }),
    );
    const line = moved.state(moved.from.id, {
      storeId: moved.grocer,
      storeOverridden: true,
    });
    const chosen = b.create("shoppingItems", line.id, line.fields);
    // Two gestures of one offline session: one version set aside.
    const response = await b.push([
      chosen,
      b.update("shoppingItems", line.id, { storeId: null }),
    ]);
    expect(statuses(response)).toEqual(["conflict", "conflict"]);
    const copyId = response.results[0].conflict!.rowId;
    expect(await readRow(database, "shoppingItems", there.id)).toMatchObject({
      storeId: moved.market,
    });
    expect(await readRow(database, "shoppingItems", copyId)).toMatchObject({
      conflictOf: there.id,
      storeId: null,
    });
    expect(
      await rowsWhere(database, "shoppingItems", "conflictOf", there.id),
    ).toHaveLength(1);
  });
});

describe("a dish moved on one device, its meals changed on the other (ticket #180)", () => {
  const ORDERS = ["A first", "B first"] as const;

  /** A dish both devices have in a meal, and two meals to move it to. */
  async function planned() {
    const dishId = newId();
    const from = mealDish("2026-12-24", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish(`Plat ${dishId}`)),
      a.create("mealDishes", from.id, from.fields),
    );
    await bothSync();
    return {
      from,
      to: mealDish("2026-12-25", "dinner", dishId),
      elsewhere: mealDish("2026-12-26", "lunch", dishId),
    };
  }

  const move = (
    device: TestDevice,
    from: { id: string },
    to: ReturnType<typeof mealDish>,
  ): PushedMutation[] => [
    device.create("mealDishes", to.id, to.fields),
    { ...device.remove("mealDishes", from.id), movedTo: to.id },
  ];

  async function inOrder(
    order: (typeof ORDERS)[number],
    fromA: PushedMutation[],
    fromB: PushedMutation[],
  ) {
    const pushA = async () => statuses(await a.push(fromA));
    const pushB = async () => statuses(await b.push(fromB));
    return order === "A first"
      ? [...(await pushA()), ...(await pushB())]
      : [...(await pushB()), ...(await pushA())];
  }

  const read = (id: string) => readRow(database, "mealDishes", id);
  const there = { deletedAt: null, ...NO_MENTION };
  const gone = { deletedAt: at("10:00"), ...NO_MENTION };

  describe.each(ORDERS)("%s", (order) => {
    it("moved to two meals: the dish is in both, without a mention", async () => {
      const { from, to, elsewhere } = await planned();
      expect(
        await inOrder(order, move(a, from, to), move(b, from, elsewhere)),
      ).toEqual(Array(4).fill("applied"));
      expect(await read(from.id)).toMatchObject(gone);
      expect(await read(to.id)).toMatchObject(there);
      expect(await read(elsewhere.id)).toMatchObject(there);
    });

    it("moved to the same meal on both sides: once, nothing to sort", async () => {
      const { from, to } = await planned();
      expect(
        await inOrder(order, move(a, from, to), move(b, from, to)),
      ).toEqual(Array(4).fill("applied"));
      expect(await read(from.id)).toMatchObject(gone);
      expect(await read(to.id)).toMatchObject(there);
    });

    it("taken out of its first meal by the other: it stays in the new one, without a mention", async () => {
      const { from, to } = await planned();
      expect(
        await inOrder(order, move(a, from, to), [
          b.remove("mealDishes", from.id),
        ]),
      ).toEqual(Array(3).fill("applied"));
      expect(await read(from.id)).toMatchObject(gone);
      expect(await read(to.id)).toMatchObject(there);
    });

    it("already in the new meal, and taken out of it by the other: it stays there, flagged", async () => {
      const { from, to } = await planned();
      await b.apply(b.create("mealDishes", to.id, to.fields));
      await b.sync();
      // A has not received that B planned it there: it creates it again.
      const moved = move(a, from, to);
      expect(
        await inOrder(order, moved, [b.remove("mealDishes", to.id)]),
      ).toContain("conflict");
      expect(await read(from.id)).toMatchObject(gone);
      expect(await read(to.id)).toMatchObject({
        deletedAt: null,
        conflictKind: "delete",
        conflictBy: BOB.userId,
      });
    });
  });
});

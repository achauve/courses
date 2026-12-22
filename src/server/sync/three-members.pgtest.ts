/**
 * The conflict rule with three members of the household (ticket #135): it
 * does not change with the number of people, and nothing proves it but a
 * case with three. A, B and C each act offline on the same row, without
 * having seen what the others did; then their devices reach the server, in
 * every order.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { TestDatabase } from "@/db/testing";
import { conflictCopyId, householdSettingsId, newId } from "@/lib/model/ids";
import type { PushedMutation } from "@/lib/sync/protocol";

import {
  ALICE,
  BOB,
  SAM,
  TestDevice,
  at,
  fields,
  mealDish,
  openSyncDatabase,
  plannedItem,
  readRow,
  rowsWhere,
  statuses,
} from "./testing";

let database: TestDatabase;
let a: TestDevice;
let b: TestDevice;
let c: TestDevice;

beforeAll(async () => {
  database = await openSyncDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  await database.client.query("delete from household_settings");
  a = new TestDevice(database, ALICE);
  b = new TestDevice(database, BOB);
  c = new TestDevice(database, SAM);
});

/** The three devices have received everything the server has. */
async function allSync(): Promise<void> {
  for (const device of [a, b, c]) await device.sync();
}

const NO_MENTION = {
  conflictOf: null,
  conflictKind: null,
  conflictBy: null,
  conflictAt: null,
};

type Who = "A" | "B" | "C";
const ORDERS: Who[][] = [
  ["A", "B", "C"],
  ["A", "C", "B"],
  ["B", "A", "C"],
  ["B", "C", "A"],
  ["C", "A", "B"],
  ["C", "B", "A"],
];
const label = (order: Who[]) => order.join(" then ");

/** Pushes what each device holds, in the order given. */
async function arrive(
  order: Who[],
  sent: Record<Who, PushedMutation[]>,
): Promise<string[]> {
  const device = { A: a, B: b, C: c };
  const result: string[] = [];
  for (const who of order) {
    result.push(...statuses(await device[who].push(sent[who])));
  }
  return result;
}

describe("a dish renamed by three members, offline", () => {
  it.each(ORDERS.map((order) => [label(order), order] as const))(
    "keeps the three names: the first arrived on the dish, each other in a copy that names its author (%s)",
    async (_, order) => {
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
      await allSync();

      const renames = {
        A: a.update(
          "dishes",
          dishId,
          { name: "Gratin dauphinois" },
          { at: at("18:40") },
        ),
        B: b.update(
          "dishes",
          dishId,
          { name: "Gratin de pommes de terre" },
          { at: at("18:41") },
        ),
        C: c.update(
          "dishes",
          dishId,
          { name: "Gratin savoyard" },
          { at: at("18:42") },
        ),
      };
      const results = await arrive(order, {
        A: [renames.A],
        B: [renames.B],
        C: [renames.C],
      });

      const [first, ...later] = order;
      expect(results).toEqual(["applied", "conflict", "conflict"]);
      // The dish keeps the version that arrived first, its ingredient and
      // its meal.
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        name: renames[first!].fields.name,
        deletedAt: null,
        ...NO_MENTION,
      });
      expect(
        await rowsWhere(database, "dishIngredients", "dishId", dishId),
      ).toHaveLength(1);
      expect(
        await rowsWhere(database, "mealDishes", "dishId", dishId),
      ).toHaveLength(1);
      // Each other version in its own copy, in the name of its author.
      const author = { A: ALICE, B: BOB, C: SAM };
      for (const who of later) {
        expect(
          await readRow(database, "dishes", conflictCopyId(renames[who].id)),
        ).toMatchObject({
          name: renames[who].fields.name,
          deletedAt: null,
          conflictOf: dishId,
          conflictKind: "edit",
          conflictBy: author[who].userId,
          conflictAt: renames[who].actedAt,
        });
      }
      expect(
        await rowsWhere(database, "dishes", "conflictOf", dishId),
      ).toHaveLength(2);
    },
  );
});

describe("the last gesture wins, with three members", () => {
  it.each(ORDERS.map((order) => [label(order), order] as const))(
    "checked state of an article: the latest of the three gestures, one row, no copy (%s)",
    async (_, order) => {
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
      await allSync();

      // Each creates the state of the article: checked at 10:00 by A,
      // unchecked at 10:10 by B, checked at 10:05 by C.
      const gesture = (device: TestDevice, checked: boolean, time: string) => {
        const item = plannedItem(meal.id, ingredientId, checked, at(time));
        return [
          device.create("shoppingItems", item.id, item.fields, {
            at: at(time),
          }),
        ];
      };
      const results = await arrive(order, {
        A: gesture(a, true, "10:00"),
        B: gesture(b, false, "10:10"),
        C: gesture(c, true, "10:05"),
      });

      expect(results).toEqual(["applied", "applied", "applied"]);
      const items = await rowsWhere(
        database,
        "shoppingItems",
        "mealDishId",
        meal.id,
      );
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({
        checked: false,
        checkedAt: at("10:10"),
        ...NO_MENTION,
      });
    },
  );

  it.each(ORDERS.map((order) => [label(order), order] as const))(
    "settings of the household: each choice to the latest of its own gestures, one row, no copy (%s)",
    async (_, order) => {
      const stores = { A: newId(), B: newId(), C: newId() };
      await a.apply(
        a.create("stores", stores.A, fields.store(`Marché ${stores.A}`, 1)),
        a.create("stores", stores.B, fields.store(`Primeur ${stores.B}`, 2)),
        a.create("stores", stores.C, fields.store(`Épicerie ${stores.C}`, 3)),
      );
      await allSync();

      // Each creates the one row of the settings, offline. The latest store
      // is the one of A, the latest length the one of C.
      const choice = (
        device: TestDevice,
        storeId: string,
        storeAt: string,
        length: number,
        lengthAt: string,
      ) => [
        device.create(
          "householdSettings",
          householdSettingsId(),
          {
            defaultStoreId: storeId,
            defaultStoreChosenAt: at(storeAt),
            planLength: length,
            planLengthChosenAt: at(lengthAt),
          },
          { at: at(storeAt > lengthAt ? storeAt : lengthAt) },
        ),
      ];
      const results = await arrive(order, {
        A: choice(a, stores.A, "10:20", 10, "10:00"),
        B: choice(b, stores.B, "10:10", 14, "10:05"),
        C: choice(c, stores.C, "10:00", 15, "10:15"),
      });

      expect(results).toEqual(["applied", "applied", "applied"]);
      const rows = await rowsWhere(
        database,
        "householdSettings",
        "id",
        householdSettingsId(),
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        defaultStoreId: stores.A,
        defaultStoreChosenAt: at("10:20"),
        planLength: 15,
        planLengthChosenAt: at("10:15"),
        ...NO_MENTION,
      });
    },
  );
});

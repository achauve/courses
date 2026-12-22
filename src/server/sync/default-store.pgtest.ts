/**
 * The default store of the household (ticket #101), on the server: the one
 * row of the settings, and how it gets along with the devices still on the
 * previous version of the application. They know nothing of the settings
 * nor of the mark of a dish line put in a store by hand: their creations
 * leave the mark out, and their changes never touch either.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { TestDatabase } from "@/db/testing";
import { householdSettingsId, newId } from "@/lib/model/ids";
import { pullResponseSchema } from "@/lib/sync/protocol";

import { readChanges } from "./pull";
import {
  ALICE,
  BOB,
  TestDevice,
  at,
  fields,
  householdSettings,
  mealDish,
  openSyncDatabase,
  readRow,
  shoppingDish,
  statuses,
} from "./testing";

let database: TestDatabase;
/** On the version of today. */
let alice: TestDevice;
/** On the previous version. */
let bob: TestDevice;

beforeAll(async () => {
  database = await openSyncDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(() => {
  alice = new TestDevice(database, ALICE);
  bob = new TestDevice(database, BOB);
});

/** A store, chosen as the default one by Alice. */
async function defaultStore(): Promise<string> {
  const storeId = newId();
  const settings = householdSettings(storeId, at("09:30"));
  await alice.apply(
    alice.create("stores", storeId, fields.store("Marché")),
    alice.create("householdSettings", settings.id, settings.fields),
  );
  return storeId;
}

/** A planned dish, without ingredient. */
async function plannedDish(): Promise<string> {
  const dishId = newId();
  const meal = mealDish("2026-12-22", "lunch", dishId);
  await alice.apply(
    alice.create("dishes", dishId, fields.dish("Tajine")),
    alice.create("mealDishes", meal.id, meal.fields),
  );
  return meal.id;
}

describe("the settings of the household", () => {
  it("are stored, and go out to the other devices", async () => {
    const storeId = await defaultStore();

    expect(
      await readRow(database, "householdSettings", householdSettingsId()),
    ).toMatchObject({ defaultStoreId: storeId });
    const response = await readChanges(database.client, 0);
    expect(response.rows.householdSettings).toMatchObject([
      { id: householdSettingsId(), defaultStoreId: storeId },
    ]);
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("are one row: another identifier is refused", async () => {
    const response = await alice.push([
      alice.create("householdSettings", newId(), {
        defaultStoreId: null,
        defaultStoreChosenAt: at("10:00"),
      }),
    ]);

    expect(response.results).toEqual([
      expect.objectContaining({ status: "rejected", reason: "invalid_row:id" }),
    ]);
  });

  it("keep a line put in « Sans magasin » by hand there", async () => {
    await defaultStore();
    const mealId = await plannedDish();
    const line = shoppingDish(mealId, false, null);

    await alice.apply(
      alice.create("shoppingDishes", line.id, {
        ...line.fields,
        storeOverridden: true,
      }),
    );

    expect(await readRow(database, "shoppingDishes", line.id)).toMatchObject({
      storeId: null,
      storeOverridden: true,
    });
  });
});

describe("a device on the previous version", () => {
  it("receives the settings and the mark in its pulls, as columns and a table it leaves out", async () => {
    // What it reads is checked against its own schemas, which drop what they
    // do not know: a table or a column more does not stop its pulls.
    await defaultStore();
    const response = await readChanges(database.client, 0);

    expect(Object.keys(response.rows)).toContain("householdSettings");
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("checks and moves a dish line without saying anything of the mark", async () => {
    const storeId = await defaultStore();
    const mealId = await plannedDish();
    const line = shoppingDish(mealId, true, at("10:00"));
    // The fields of a creation of before: no mark.
    const { mealDishId, storeId: none, checked, checkedAt } = line.fields;
    const ofBefore = { mealDishId, storeId: none, checked, checkedAt };

    await bob.apply(bob.create("shoppingDishes", line.id, ofBefore));
    expect(await readRow(database, "shoppingDishes", line.id)).toMatchObject({
      checked: true,
      storeId: null,
      storeOverridden: false,
    });

    // Moved to a store: its store keeps it there (`dishLineStore`).
    const other = newId();
    await bob.apply(
      bob.create("stores", other, fields.store("Primeur", 2)),
      bob.update("shoppingDishes", line.id, { storeId: other }),
    );
    expect(await readRow(database, "shoppingDishes", line.id)).toMatchObject({
      storeId: other,
      storeOverridden: false,
    });
    expect(
      await readRow(database, "householdSettings", householdSettingsId()),
    ).toMatchObject({ defaultStoreId: storeId });
  });

  it("checks a line put in « Sans magasin » by hand without moving it", async () => {
    await defaultStore();
    const mealId = await plannedDish();
    const line = shoppingDish(mealId, false, null);
    await alice.apply(
      alice.create("shoppingDishes", line.id, {
        ...line.fields,
        storeOverridden: true,
      }),
    );
    await bob.sync();

    await bob.apply(
      bob.update(
        "shoppingDishes",
        line.id,
        { checked: true, checkedAt: at("10:10") },
        { at: at("10:10") },
      ),
    );

    expect(await readRow(database, "shoppingDishes", line.id)).toMatchObject({
      checked: true,
      storeId: null,
      storeOverridden: true,
    });
  });

  it("an up-to-date device checks a dish line put in « Sans magasin » by hand meanwhile, as a device of before (ticket #138)", async () => {
    await defaultStore();
    const mealId = await plannedDish();
    const line = shoppingDish(mealId, false, null);
    await alice.apply(
      alice.create("shoppingDishes", line.id, {
        ...line.fields,
        storeOverridden: true,
      }),
    );

    // Bob, offline, checks the line he never touched: his engine leaves
    // `storeOverridden` out, at its added-later value (`toPushed`).
    const { storeOverridden, ...sent } = shoppingDish(
      mealId,
      true,
      at("10:10"),
    ).fields;
    expect(storeOverridden).toBe(false);
    const response = await bob.push([
      bob.create("shoppingDishes", line.id, sent, { at: at("10:10") }),
    ]);

    // No copy: the check joins the choice of « Sans magasin ».
    expect(response.results).toEqual([
      expect.objectContaining({ status: "applied" }),
    ]);
    expect(await readRow(database, "shoppingDishes", line.id)).toMatchObject({
      checked: true,
      storeId: null,
      storeOverridden: true,
      conflictKind: null,
    });
  });

  it("renames and moves the default store without erasing the choice", async () => {
    const storeId = await defaultStore();
    await bob.sync();

    const response = await bob.push([
      bob.update("stores", storeId, { label: "Marché du samedi" }),
      bob.update("stores", storeId, { position: 5 }),
    ]);

    expect(statuses(response)).toEqual(["applied", "applied"]);
    expect(await readRow(database, "stores", storeId)).toMatchObject({
      label: "Marché du samedi",
      position: 5,
      conflictKind: null,
    });
    expect(
      await readRow(database, "householdSettings", householdSettingsId()),
    ).toMatchObject({ defaultStoreId: storeId, conflictKind: null });
  });
});

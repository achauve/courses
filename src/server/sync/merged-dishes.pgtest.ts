/**
 * The dish that replaces a merged one (ticket #275), on the server: the
 * migration, what a push accepts, and how it gets along with the devices
 * still on the previous version of the application, which know nothing of
 * it. The rule of the conflicts is the ordinary one.
 */
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listMigrations, migrate, MIGRATIONS_DIR } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import {
  mealDishId,
  newId,
  plannedShoppingItemId,
  type MealSlot,
} from "@/lib/model/ids";
import { pullResponseSchema } from "@/lib/sync/protocol";

import { readChanges } from "./pull";
import {
  ALICE,
  BOB,
  TestDevice,
  at,
  openSyncDatabase,
  readRow,
  rowsWhere,
  statuses,
} from "./testing";

describe("the migration", () => {
  let database: TestDatabase;

  beforeEach(async () => {
    database = await openTestDatabase();
    return () => database.close();
  });

  const insertDish = async (name: string): Promise<string> => {
    const id = newId();
    // As the server of the previous version does, after a rollback too.
    await database.client.query(
      "insert into dishes (id, name) values ($1, $2)",
      [id, name],
    );
    return id;
  };
  const mergedInto = async (id: string) =>
    (
      await database.client.query<{ merged_into: string | null }>(
        "select merged_into from dishes where id = $1",
        [id],
      )
    ).rows[0]!.merged_into;

  it("merges no dish of before", async () => {
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of await listMigrations()) {
        if (name.endsWith("_dish_merged_into.sql")) break;
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(database.client, dir);
    } finally {
      await rm(dir, { recursive: true });
    }
    const id = await insertDish("Pizza");
    await migrate(database.client);
    expect(await mergedInto(id)).toBeNull();
  });

  it("lets the previous server insert a dish without it, and refuses an unknown dish", async () => {
    await migrate(database.client);
    const id = await insertDish("Sushis");
    expect(await mergedInto(id)).toBeNull();
    await expect(
      database.client.query(
        "update dishes set merged_into = $2 where id = $1",
        [id, newId()],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("pushes and pulls", () => {
  let database: TestDatabase;
  let alice: TestDevice;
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

  /** A dish as a device of the previous version creates it: no merge. */
  async function dish(name: string): Promise<string> {
    const id = newId();
    await alice.apply(
      alice.create("dishes", id, {
        name,
        recipeUrl: null,
        course: "main",
        defaultStoreId: null,
      }),
    );
    return id;
  }

  /** What merging a dish sends: two mutations, in this order. */
  const merge = (
    device: TestDevice,
    id: string,
    kept: string,
    time = "10:00",
  ) =>
    [
      device.update("dishes", id, { mergedInto: kept }, { at: at(time) }),
      device.remove("dishes", id, { at: at(time) }),
    ] as const;

  async function twoDishes(): Promise<[old: string, kept: string]> {
    const dishes: [string, string] = [
      await dish("Gratin 2"),
      await dish("Gratin"),
    ];
    await alice.sync();
    await bob.sync();
    return dishes;
  }

  it("stores a merge, and gives it to the other devices", async () => {
    const [old, kept] = await twoDishes();
    expect(await readRow(database, "dishes", old)).toMatchObject({
      mergedInto: null,
    });
    await alice.apply(...merge(alice, old, kept));

    const response = await readChanges(database.client, 0);
    expect(response.rows.dishes?.find((row) => row.id === old)).toMatchObject({
      mergedInto: kept,
      deletedAt: expect.any(String),
      conflictKind: null,
    });
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("refuses a dish that is not an identifier", async () => {
    const [old] = await twoDishes();
    const change = alice.update("dishes", old, { mergedInto: "Gratin" });
    expect((await alice.push([change])).results).toEqual([
      { id: change.id, status: "rejected", reason: "invalid_row:mergedInto" },
    ]);
  });

  it("refuses a dish the server does not have, without blocking the queue", async () => {
    const [old] = await twoDishes();
    const response = await alice.push([
      alice.update("dishes", old, { mergedInto: newId() }),
      alice.update("dishes", old, { name: "Gratin 3" }),
    ]);
    expect(statuses(response)).toEqual(["rejected", "applied"]);
  });

  it("accepts a meal of the merged dish added meanwhile, which stays merged", async () => {
    const [old, kept] = await twoDishes();
    await alice.apply(...merge(alice, old, kept));

    const planned = mealDishId("2026-12-22", "dinner" as MealSlot, old);
    await bob.apply(
      bob.create("mealDishes", planned, {
        date: "2026-12-22",
        slot: "dinner",
        dishId: old,
      }),
    );
    expect(await readRow(database, "dishes", old)).toMatchObject({
      mergedInto: kept,
      deletedAt: expect.anything(),
    });
  });

  it("accepts the state of an article of the dish kept in a meal of the merged one", async () => {
    const [old, kept] = await twoDishes();
    const planned = mealDishId("2026-12-23", "dinner", old);
    const cream = newId();
    await alice.apply(
      alice.create("mealDishes", planned, {
        date: "2026-12-23",
        slot: "dinner",
        dishId: old,
      }),
      alice.create("dishIngredients", cream, {
        dishId: kept,
        label: "Crème",
        position: 1,
        defaultStoreId: null,
      }),
      ...merge(alice, old, kept),
      alice.create("shoppingItems", plannedShoppingItemId(planned, cream), {
        kind: "planned",
        label: null,
        mealDishId: planned,
        dishIngredientId: cream,
        storeId: null,
        storeOverridden: false,
        checked: true,
        checkedAt: at("10:05"),
      }),
    );
    expect(
      await readRow(
        database,
        "shoppingItems",
        plannedShoppingItemId(planned, cream),
      ),
    ).toMatchObject({ checked: true });
  });

  it.each([
    ["the change comes after", ["alice", "bob"]],
    ["the change comes first", ["bob", "alice"]],
  ])(
    "keeps a dish changed on the other side, to be sorted, with its merge: %s",
    async (_, order) => {
      const [old, kept] = await twoDishes();
      // On a device of the previous version too: it says nothing of a merge.
      const pushes = {
        alice: () => alice.push([...merge(alice, old, kept)]),
        bob: () => bob.push([bob.update("dishes", old, { name: "Tian" })]),
      };
      for (const name of order) await pushes[name as "alice" | "bob"]();

      expect(await readRow(database, "dishes", old)).toMatchObject({
        name: "Tian",
        deletedAt: null,
        conflictKind: "delete",
        mergedInto: kept,
      });
      expect(await rowsWhere(database, "dishes", "conflictOf", old)).toEqual(
        [],
      );
    },
  );

  it("keeps a dish merged into two others, to be sorted", async () => {
    const [old, kept] = await twoDishes();
    const other = await dish("Gratin de famille");
    await bob.sync();
    await alice.push([...merge(alice, old, kept)]);
    await bob.push([...merge(bob, old, other, "10:10")]);

    expect(await readRow(database, "dishes", old)).toMatchObject({
      deletedAt: null,
      conflictKind: "delete",
      mergedInto: other,
    });
    expect(await rowsWhere(database, "dishes", "conflictOf", old)).toEqual([]);
  });

  it("known limit: deletes both dishes when each is merged into the other", async () => {
    const [old, kept] = await twoDishes();
    await alice.apply(...merge(alice, old, kept));
    await bob.apply(...merge(bob, kept, old));
    for (const id of [old, kept]) {
      expect(await readRow(database, "dishes", id)).toMatchObject({
        deletedAt: expect.anything(),
        conflictKind: null,
      });
    }
  });
});

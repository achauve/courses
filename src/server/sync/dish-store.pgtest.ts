/**
 * The store of a dish without ingredient (ticket #124), on the server: the
 * migration, what a push accepts, and how it gets along with the devices
 * still on the previous version of the application, which know nothing of
 * it: their creations leave it out, their changes never send it.
 */
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { listMigrations, migrate, MIGRATIONS_DIR } from "@/db/migrate";
import { openTestDatabase, type TestDatabase } from "@/db/testing";
import { newId } from "@/lib/model/ids";
import { pullResponseSchema } from "@/lib/sync/protocol";

import { readChanges } from "./pull";
import {
  ALICE,
  BOB,
  TestDevice,
  at,
  openSyncDatabase,
  readRow,
  statuses,
} from "./testing";

describe("the migration", () => {
  let database: TestDatabase;

  beforeEach(async () => {
    database = await openTestDatabase();
    return () => database.close();
  });

  /** Applies the migrations before the store of a dish: a database of before. */
  async function migrateBefore(): Promise<void> {
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of await listMigrations()) {
        if (name.endsWith("_dish_default_store.sql")) break;
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(database.client, dir);
    } finally {
      await rm(dir, { recursive: true });
    }
  }

  it("gives no store to the dishes of before", async () => {
    await migrateBefore();
    const id = newId();
    await database.client.query(
      "insert into dishes (id, name) values ($1, 'Pizza')",
      [id],
    );

    await migrate(database.client);

    const { rows } = await database.client.query<{
      default_store_id: string | null;
    }>("select default_store_id from dishes where id = $1", [id]);
    expect(rows).toEqual([{ default_store_id: null }]);
  });

  it("lets the previous server insert a dish without it, and refuses an unknown store", async () => {
    await migrate(database.client);

    // As the server of the previous version would, after a rollback.
    const id = newId();
    await database.client.query(
      "insert into dishes (id, name) values ($1, 'Sushis')",
      [id],
    );
    expect(
      (
        await database.client.query(
          "select default_store_id from dishes where id = $1",
          [id],
        )
      ).rows,
    ).toEqual([{ default_store_id: null }]);
    await expect(
      database.client.query(
        "update dishes set default_store_id = $2 where id = $1",
        [id, newId()],
      ),
    ).rejects.toThrow(/foreign key/);
  });
});

describe("pushes and pulls", () => {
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

  async function store(label: string): Promise<string> {
    const id = newId();
    await alice.apply(alice.create("stores", id, { label, position: 1 }));
    return id;
  }

  async function pizza(storeId: string | null): Promise<string> {
    const dishId = newId();
    await alice.apply(
      alice.create("dishes", dishId, {
        name: "Pizza",
        recipeUrl: null,
        course: "main",
        defaultStoreId: storeId,
      }),
    );
    return dishId;
  }

  it("stores the store of a dish, and gives it to the other devices", async () => {
    const baker = await store("Boulangerie");
    const market = await store("Marché");
    const dishId = await pizza(baker);
    await alice.sync();
    await alice.apply(
      alice.update("dishes", dishId, { defaultStoreId: market }),
    );

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      defaultStoreId: market,
    });
    const response = await readChanges(database.client, 0);
    expect(
      response.rows.dishes?.find((dish) => dish.id === dishId),
    ).toMatchObject({ defaultStoreId: market });
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("refuses a store that is not an identifier", async () => {
    const dishId = await pizza(null);
    await alice.sync();
    const change = alice.update("dishes", dishId, { defaultStoreId: "Marché" });

    const response = await alice.push([change]);

    expect(response.results).toEqual([
      {
        id: change.id,
        status: "rejected",
        reason: "invalid_row:defaultStoreId",
      },
    ]);
  });

  it("gives no store to a dish created by a device on the previous version", async () => {
    const dishId = newId();

    await bob.apply(
      bob.create("dishes", dishId, {
        name: "Sushis",
        recipeUrl: null,
        course: "main",
      }),
    );

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Sushis",
      defaultStoreId: null,
    });
  });

  it("lets a device on the previous version rename a dish without taking its store, nor a conflict", async () => {
    const baker = await store("Boulangerie");
    const dishId = await pizza(null);
    await bob.sync();
    // Alice chooses its store after Bob read it: Bob's change is concurrent,
    // but it does not touch the store.
    await alice.sync();
    await alice.apply(
      alice.update(
        "dishes",
        dishId,
        { defaultStoreId: baker },
        { at: at("10:05") },
      ),
    );

    const response = await bob.push([
      bob.update(
        "dishes",
        dishId,
        { name: "Pizza maison" },
        { at: at("10:10") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Pizza maison",
      defaultStoreId: baker,
      conflictKind: null,
    });
  });
});

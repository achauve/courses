/**
 * The course of a dish (ticket #93), on the server: the migration, what a
 * push accepts, and how it gets along with the devices still on the previous
 * version of the application, which know nothing of the course: their
 * creations leave it out, their changes never send it.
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

  /** Applies the migrations before the course: a database of before. */
  async function migrateBefore(): Promise<void> {
    const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
    try {
      for (const name of await listMigrations()) {
        if (name.endsWith("_dish_course.sql")) break;
        await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
      }
      await migrate(database.client, dir);
    } finally {
      await rm(dir, { recursive: true });
    }
  }

  it("makes a main of every dish of before", async () => {
    await migrateBefore();
    const ids = [newId(), newId()];
    for (const [index, id] of ids.entries()) {
      await database.client.query(
        "insert into dishes (id, name) values ($1, $2)",
        [id, `Plat ${index}`],
      );
    }

    await migrate(database.client);

    const { rows } = await database.client.query<{ course: string }>(
      "select course from dishes where id = any($1)",
      [ids],
    );
    expect(rows.map((row) => row.course)).toEqual(["main", "main"]);
  });

  it("gives a main to a dish the previous server inserts, and refuses another course", async () => {
    await migrate(database.client);

    // As the server of the previous version would, after a rollback.
    const id = newId();
    await database.client.query(
      "insert into dishes (id, name) values ($1, 'Couscous')",
      [id],
    );
    expect(
      (
        await database.client.query<{ course: string }>(
          "select course from dishes where id = $1",
          [id],
        )
      ).rows,
    ).toEqual([{ course: "main" }]);
    await expect(
      database.client.query("update dishes set course = 'plat' where id = $1", [
        id,
      ]),
    ).rejects.toThrow(/check constraint/);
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

  async function dessert(): Promise<string> {
    const dishId = newId();
    await alice.apply(
      alice.create("dishes", dishId, {
        name: "Tarte Tatin",
        recipeUrl: null,
        course: "dessert",
      }),
    );
    return dishId;
  }

  it("stores the course, and gives it to the other devices", async () => {
    const dishId = await dessert();
    await alice.sync();
    await alice.apply(alice.update("dishes", dishId, { course: "starter" }));

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      course: "starter",
    });
    const response = await readChanges(database.client, 0);
    expect(
      response.rows.dishes?.find((dish) => dish.id === dishId),
    ).toMatchObject({ course: "starter" });
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it.each([["plat"], ["Dessert"], [""], [null]])(
    "refuses the course %j, on a creation and on a change",
    async (course) => {
      const dishId = await dessert();
      await alice.sync();
      const creation = alice.create("dishes", newId(), {
        name: "Soupe",
        recipeUrl: null,
        course,
      });
      const change = alice.update("dishes", dishId, { course });

      const response = await alice.push([creation, change]);

      expect(response.results).toEqual([
        { id: creation.id, status: "rejected", reason: "invalid_row:course" },
        { id: change.id, status: "rejected", reason: "invalid_row:course" },
      ]);
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        course: "dessert",
      });
    },
  );

  it("makes a main of a dish created by a device on the previous version", async () => {
    const dishId = newId();

    await bob.apply(bob.create("dishes", dishId, { name: "Couscous" }));

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Couscous",
      recipeUrl: null,
      course: "main",
    });
  });

  it("lets a device on the previous version rename a dish without resetting its course, nor a conflict", async () => {
    const dishId = await dessert();
    await bob.sync();
    // Alice makes a starter of it after Bob read it: Bob's change is
    // concurrent, but it does not touch the course.
    await alice.sync();
    await alice.apply(
      alice.update(
        "dishes",
        dishId,
        { course: "starter" },
        { at: at("10:05") },
      ),
    );

    const response = await bob.push([
      bob.update(
        "dishes",
        dishId,
        { name: "Tarte Tatin maison" },
        { at: at("10:10") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Tarte Tatin maison",
      course: "starter",
      conflictKind: null,
    });
  });

  it("keeps both courses set on each side, the second as a copy to sort out", async () => {
    const dishId = await dessert();
    await alice.sync();
    await bob.sync();
    await alice.apply(
      alice.update(
        "dishes",
        dishId,
        { course: "starter" },
        { at: at("10:05") },
      ),
    );

    const response = await bob.push([
      bob.update("dishes", dishId, { course: "main" }, { at: at("10:10") }),
    ]);

    expect(statuses(response)).toEqual(["conflict"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      course: "starter",
    });
  });
});

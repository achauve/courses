import { afterAll, beforeAll, describe, expect, it } from "vitest";

import type { TestDatabase } from "@/db/testing";
import { conflictCopyId, newId } from "@/lib/model/ids";
import {
  EVERY_INITIAL_CATEGORY,
  RETIRED_INITIAL_CATEGORIES,
} from "@/lib/model/initial-data";
import { pullResponseSchema } from "@/lib/sync/protocol";

import { readChanges, recordMember } from "./pull";
import {
  ALICE,
  BOB,
  TestDevice,
  at,
  fields,
  openSyncDatabase,
} from "./testing";

let database: TestDatabase;

beforeAll(async () => {
  database = await openSyncDatabase();
});

afterAll(async () => {
  await database.close();
});

const pull = (cursor: number, pageSize?: number) =>
  readChanges(database.client, cursor, pageSize);

describe("pull", () => {
  it("gives everything to a device that has nothing", async () => {
    const response = await pull(0);

    // The initial categories, inserted by a migration, Normal and Long
    // deleted by another one: a deletion goes out like any other row.
    expect(response.rows.categories?.map((row) => row.id).sort()).toEqual(
      EVERY_INITIAL_CATEGORY.map((category) => category.id).sort(),
    );
    expect(
      response.rows.categories
        ?.filter((row) => row.deletedAt !== null)
        .map((row) => row.id)
        .sort(),
    ).toEqual(RETIRED_INITIAL_CATEGORIES.map((category) => category.id).sort());
    expect(response.hasMore).toBe(false);
    expect(response.cursor).toBeGreaterThan(0);
    // What goes out is what a device accepts.
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("names everyone it has seen sync, with the latest name of their session", async () => {
    await recordMember(database.client, ALICE);
    await recordMember(database.client, BOB);
    await recordMember(database.client, { ...BOB, displayName: "Robert" });

    const { members } = await pull(0);

    expect(members).toEqual(
      expect.arrayContaining([
        { id: ALICE.userId, displayName: ALICE.displayName },
        { id: BOB.userId, displayName: "Robert" },
      ]),
    );
    expect(members!.filter((member) => member.id === BOB.userId)).toHaveLength(
      1,
    );
  });

  it("gives only what changed above the cursor, deletions included", async () => {
    const device = new TestDevice(database, ALICE);
    const kept = newId();
    const removed = newId();
    await device.apply(
      device.create("dishes", kept, fields.dish("Gardé")),
      device.create("dishes", removed, fields.dish("Supprimé")),
    );
    const { cursor } = await pull(0);
    expect((await pull(cursor)).rows).toEqual({});

    await device.sync();
    await device.apply(device.remove("dishes", removed, { at: at("16:00") }));
    const response = await pull(cursor);

    expect(response.rows).toEqual({
      dishes: [
        expect.objectContaining({ id: removed, deletedAt: at("16:00") }),
      ],
    });
    expect(response.cursor).toBe(response.rows.dishes![0]!.serverVersion);
    expect(response.hasMore).toBe(false);
    // Nothing new: the cursor does not move.
    expect(await pull(response.cursor)).toMatchObject({
      rows: {},
      cursor: response.cursor,
      hasMore: false,
    });
  });

  it("gives the conflict copies, with their mention", async () => {
    const a = new TestDevice(database, ALICE);
    const b = new TestDevice(database, BOB);
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Bouillabaisse")));
    await a.sync();
    await b.sync();
    const { cursor } = await pull(0);

    await a.apply(
      a.update("dishes", dishId, { name: "Bouillabaisse du port" }),
    );
    const rename = b.update(
      "dishes",
      dishId,
      { name: "Bouillabaisse maison" },
      { at: at("17:10") },
    );
    await b.push([rename]);

    const response = await pull(cursor);
    expect(pullResponseSchema.parse(response)).toEqual(response);
    expect(response.rows.dishes).toEqual([
      expect.objectContaining({ id: dishId, name: "Bouillabaisse du port" }),
      expect.objectContaining({
        id: conflictCopyId(rename.id),
        name: "Bouillabaisse maison",
        conflictOf: dishId,
        conflictKind: "edit",
        conflictBy: BOB.userId,
        conflictAt: at("17:10"),
      }),
    ]);
  });

  it("gives the changes page by page, in version order across tables", async () => {
    const device = new TestDevice(database, ALICE);
    const { cursor: start } = await pull(0);
    const dishId = newId();
    await device.apply(
      device.create("stores", newId(), fields.store("Primeur")),
      device.create("dishes", dishId, fields.dish("Navarin")),
      device.create(
        "dishIngredients",
        newId(),
        fields.ingredient(dishId, "Agneau"),
      ),
      device.create("categories", newId(), fields.category("Fêtes")),
      device.create("dishes", newId(), fields.dish("Bûche")),
    );

    const versions: number[] = [];
    let cursor = start;
    let pages = 0;
    for (;;) {
      const page = await pull(cursor, 2);
      const received = Object.values(page.rows)
        .flat()
        .map((row) => row.serverVersion!);
      expect(received.length).toBeLessThanOrEqual(2);
      // A page never skips a row: everything in it is above the cursor and
      // at most at the new one.
      for (const version of received) {
        expect(version).toBeGreaterThan(cursor);
        expect(version).toBeLessThanOrEqual(page.cursor);
      }
      versions.push(...received);
      cursor = page.cursor;
      pages += 1;
      if (!page.hasMore) break;
    }

    expect(pages).toBe(3);
    expect(versions).toHaveLength(5);
    expect(new Set(versions).size).toBe(5);
  });
});

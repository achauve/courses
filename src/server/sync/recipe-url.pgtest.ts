/**
 * The link of a dish to its recipe (ticket #92), on the server: what it
 * accepts, and how it gets along with the devices still on the previous
 * version of the application, which know nothing of the link: their
 * creations leave it out, their changes never send it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { TestDatabase } from "@/db/testing";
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

const LINK = "https://recettes.example.test/tajine";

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

async function dishWithLink(): Promise<string> {
  const dishId = newId();
  await alice.apply(
    alice.create("dishes", dishId, { name: "Tajine", recipeUrl: LINK }),
  );
  return dishId;
}

describe("the link of a dish", () => {
  it("is stored, and goes out with the dish to the other devices", async () => {
    const dishId = await dishWithLink();

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      recipeUrl: LINK,
    });
    const response = await readChanges(database.client, 0);
    expect(
      response.rows.dishes?.find((dish) => dish.id === dishId),
    ).toMatchObject({ recipeUrl: LINK });
    expect(pullResponseSchema.parse(response)).toEqual(response);
  });

  it("changes, and goes away when it is set to none", async () => {
    const dishId = await dishWithLink();
    await alice.sync();
    const other = "http://www.example.test/recette?id=4#etapes";

    await alice.apply(alice.update("dishes", dishId, { recipeUrl: other }));
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      recipeUrl: other,
    });

    await alice.sync();
    await alice.apply(alice.update("dishes", dishId, { recipeUrl: null }));
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      recipeUrl: null,
    });
  });

  it.each([
    ["a script", "javascript:alert(1)"],
    ["data", "data:text/html,<script>alert(1)</script>"],
    ["a file", "file:///etc/passwd"],
    ["another scheme", "ftp://example.test/recette"],
    ["an address without scheme", "www.example.test/recette"],
    ["an address without its slashes", "https:recettes.example.test/tajine"],
    ["a line break inside", "https://recettes.exa\nmple.test/tajine"],
    ["spaces around", " https://autres.example.test/tajine "],
    ["a too long address", `https://example.test/${"a".repeat(2048)}`],
    ["no text", ""],
  ])("refuses %s, on a creation and on a change", async (_case, recipeUrl) => {
    const dishId = await dishWithLink();
    await alice.sync();
    const creation = alice.create("dishes", newId(), {
      name: "Curry",
      recipeUrl,
    });
    const change = alice.update("dishes", dishId, { recipeUrl });

    const response = await alice.push([creation, change]);

    expect(response.results).toEqual([
      { id: creation.id, status: "rejected", reason: "invalid_row:recipeUrl" },
      { id: change.id, status: "rejected", reason: "invalid_row:recipeUrl" },
    ]);
    expect(await readRow(database, "dishes", creation.rowId)).toBeUndefined();
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      recipeUrl: LINK,
    });
  });

  it("cannot be written otherwise either: the database refuses another scheme", async () => {
    const dishId = await dishWithLink();

    await expect(
      database.client.query(
        "update dishes set recipe_url = 'javascript:alert(1)' where id = $1",
        [dishId],
      ),
    ).rejects.toThrow(/check constraint/);
    for (const value of ["https:example.test", "https://example.test/a b"]) {
      await expect(
        database.client.query(
          "update dishes set recipe_url = $2 where id = $1",
          [dishId, value],
        ),
      ).rejects.toThrow(/check constraint/);
    }
  });
});

describe("a device on the previous version", () => {
  it("creates a dish without saying anything of the link: it has none", async () => {
    const dishId = newId();

    await bob.apply(bob.create("dishes", dishId, { name: "Couscous" }));

    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Couscous",
      recipeUrl: null,
    });
  });

  it("renames a dish without erasing its link, and without conflict", async () => {
    const dishId = await dishWithLink();
    await bob.sync();

    // Alice changes the link after Bob read the dish: Bob's change is
    // concurrent, but it does not touch the link.
    await alice.sync();
    const other = "https://autres.example.test/tajine";
    await alice.apply(
      alice.update("dishes", dishId, { recipeUrl: other }, { at: at("10:05") }),
    );
    const response = await bob.push([
      bob.update(
        "dishes",
        dishId,
        { name: "Tajine aux olives" },
        { at: at("10:10") },
      ),
    ]);

    expect(statuses(response)).toEqual(["applied"]);
    expect(response.rows.dishes).toMatchObject([
      { id: dishId, name: "Tajine aux olives", recipeUrl: other },
    ]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Tajine aux olives",
      recipeUrl: other,
      conflictKind: null,
    });
  });

  it("brings back a dish deleted elsewhere with its link", async () => {
    // Re-creating the dish (the same identifier, as a creation of the
    // previous version queued before the deletion) leaves the link alone.
    const dishId = await dishWithLink();
    await alice.sync();
    await alice.apply(alice.remove("dishes", dishId, { at: at("10:05") }));

    const response = await bob.push([
      bob.create("dishes", dishId, { name: "Tajine" }, { at: at("10:10") }),
    ]);

    expect(statuses(response)).not.toContain("rejected");
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      recipeUrl: LINK,
    });
  });
});

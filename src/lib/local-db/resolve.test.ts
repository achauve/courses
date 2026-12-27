import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mealDishId, mealRemarkId, newId } from "@/lib/model/ids";
import { newRowDefaults, type Rows } from "@/lib/model/schema";
import type { TableName } from "@/lib/model/tables";

import type { LocalDb } from "./db";
import { listPendingMutations } from "./mutations";
import {
  carriedValues,
  resolutionChoices,
  resolveConflict,
  type ResolutionChoice,
} from "./resolve";
import { createTestDb } from "./testing";

const TODAY = "2026-12-21";
const BOB = "b0b00000-0000-4000-8000-000000000002";
const AT = "2026-12-18T18:42:00.000Z";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

/** A row as the server sends it. */
const synced = (version: number) => ({
  ...newRowDefaults(),
  serverVersion: version,
  createdAt: AT,
  updatedAt: AT,
});

const copyOf = (id: string) => ({
  conflictOf: id,
  conflictKind: "edit" as const,
  conflictBy: BOB,
  conflictAt: AT,
});

const deleteMention = {
  conflictKind: "delete" as const,
  conflictBy: BOB,
  conflictAt: AT,
};

async function dishPair() {
  const original = {
    ...synced(3),
    id: newId(),
    name: "Gratin dauphinois",
    recipeUrl: null,
    course: "main" as const,
    defaultStoreId: null,
    mergedInto: null,
  };
  const copy = {
    ...synced(4),
    id: newId(),
    name: "Gratin de mamie",
    recipeUrl: null,
    course: "main" as const,
    defaultStoreId: null,
    mergedInto: null,
    ...copyOf(original.id),
  };
  await db.dishes.bulkAdd([original, copy]);
  return { original, copy };
}

const resolve = (table: TableName, rowId: string, choice: ResolutionChoice) =>
  resolveConflict(db, { table, rowId }, choice, { today: TODAY });

describe("resolutionChoices", () => {
  it("offers three choices for a copy next to its original, two for a link", () => {
    const original = {
      ...synced(3),
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    const copy = { ...original, id: newId(), ...copyOf(original.id) };
    expect(resolutionChoices({ table: "dishes", row: copy, original })).toEqual(
      ["keepCurrent", "keepOther", "keepBoth"],
    );

    const planned = {
      ...synced(3),
      id: newId(),
      kind: "planned" as const,
      label: null,
      mealDishId: newId(),
      dishIngredientId: newId(),
      storeId: newId(),
      storeOverridden: true,
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
    };
    expect(
      resolutionChoices({
        table: "shoppingItems",
        row: { ...planned, id: newId(), ...copyOf(planned.id) },
        original: planned,
      }),
    ).toEqual(["keepCurrent", "keepOther"]);
  });

  it("offers to keep or delete a row kept against a deletion, or a copy left alone", () => {
    const row = {
      ...synced(3),
      id: newId(),
      name: "Curry",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
      ...deleteMention,
    };
    expect(resolutionChoices({ table: "dishes", row, original: null })).toEqual(
      ["keep", "remove"],
    );
    const copy = { ...row, ...copyOf(newId()) };
    expect(
      resolutionChoices({
        table: "dishes",
        row: copy,
        original: { ...row, deletedAt: AT, conflictKind: null },
      }),
    ).toEqual(["keep", "remove"]);
  });
});

describe("carriedValues", () => {
  it("carries the values that differ, never the checked box", () => {
    const original = {
      ...synced(3),
      id: newId(),
      kind: "manual" as const,
      label: "Papier cadeau",
      mealDishId: null,
      dishIngredientId: null,
      storeId: null,
      storeOverridden: false,
      checked: false,
      checkedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      removed: null,
      removedAt: null,
    };
    const copy = {
      ...original,
      id: newId(),
      label: "Papier cadeau doré",
      checked: true,
      checkedAt: AT,
      ...copyOf(original.id),
    };
    expect(carriedValues("shoppingItems", copy, original)).toEqual({
      label: "Papier cadeau doré",
    });
  });
});

describe("resolveConflict", () => {
  it("keeps the version in place: the copy is deleted, nothing else", async () => {
    const { original, copy } = await dishPair();

    expect(await resolve("dishes", copy.id, "keepCurrent")).toBe(true);

    expect(await db.dishes.get(original.id)).toEqual(original);
    expect((await db.dishes.get(copy.id))!.deletedAt).not.toBeNull();
    expect(await listPendingMutations(db)).toMatchObject([
      { table: "dishes", rowId: copy.id, type: "delete" },
    ]);
  });

  it("keeps the other version: its name goes to the dish in place, in one gesture", async () => {
    const { original, copy } = await dishPair();

    await resolve("dishes", copy.id, "keepOther");

    expect(await db.dishes.get(original.id)).toMatchObject({
      name: "Gratin de mamie",
      deletedAt: null,
    });
    expect((await db.dishes.get(copy.id))!.deletedAt).not.toBeNull();
    const mutations = await listPendingMutations(db);
    expect(mutations).toMatchObject([
      {
        rowId: original.id,
        type: "update",
        fields: { name: "Gratin de mamie" },
      },
      { rowId: copy.id, type: "delete" },
    ]);
    expect(new Set(mutations.map((mutation) => mutation.batchId)).size).toBe(1);
  });

  it("keeps both: the copy only loses its mention", async () => {
    const { copy } = await dishPair();

    await resolve("dishes", copy.id, "keepBoth");

    expect(await db.dishes.get(copy.id)).toMatchObject({
      name: "Gratin de mamie",
      deletedAt: null,
      conflictOf: null,
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });
    expect(await listPendingMutations(db)).toMatchObject([
      {
        rowId: copy.id,
        type: "update",
        fields: {
          conflictOf: null,
          conflictKind: null,
          conflictBy: null,
          conflictAt: null,
        },
      },
    ]);
  });

  it("deletes a dish kept against a deletion as its screen would, meals to come included", async () => {
    const dish = {
      ...synced(3),
      id: newId(),
      name: "Tajine",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
      ...deleteMention,
    };
    await db.dishes.add(dish);
    const meal = (date: string) => ({
      ...synced(4),
      id: mealDishId(date, "dinner", dish.id),
      date,
      slot: "dinner" as const,
      dishId: dish.id,
    });
    await db.mealDishes.bulkAdd([meal("2026-12-14"), meal(TODAY)]);

    await resolve("dishes", dish.id, "remove");

    expect((await db.dishes.get(dish.id))!.deletedAt).not.toBeNull();
    // The past meal stays in the history; the one to come is taken out.
    expect(
      (await db.mealDishes.orderBy("date").toArray()).map((row) => [
        row.date,
        row.deletedAt === null,
      ]),
    ).toEqual([
      ["2026-12-14", true],
      [TODAY, false],
    ]);
  });

  it("brings the original of a link back rather than keeping a copy of it", async () => {
    const dishId = newId();
    const original: Rows["mealDishes"] = {
      ...synced(3),
      id: mealDishId(TODAY, "lunch", dishId),
      date: TODAY,
      slot: "lunch",
      dishId,
      deletedAt: AT,
    };
    const copy = {
      ...original,
      id: newId(),
      deletedAt: null,
      ...copyOf(original.id),
    };
    await db.mealDishes.bulkAdd([original, copy]);

    await resolve("mealDishes", copy.id, "keep");

    expect(await db.mealDishes.get(original.id)).toMatchObject({
      deletedAt: null,
      conflictKind: null,
    });
    expect((await db.mealDishes.get(copy.id))!.deletedAt).not.toBeNull();
  });

  describe("the note of a meal (ticket #179)", () => {
    async function remarkPair(deletedAt: string | null = null) {
      const original: Rows["mealRemarks"] = {
        ...synced(3),
        id: mealRemarkId(TODAY, "dinner"),
        date: TODAY,
        slot: "dinner",
        label: "6 personnes",
        deletedAt,
      };
      const copy: Rows["mealRemarks"] = {
        ...original,
        id: newId(),
        label: "8 personnes",
        deletedAt: null,
        ...copyOf(original.id),
      };
      await db.mealRemarks.bulkAdd([original, copy]);
      return { original, copy };
    }
    const live = async () =>
      (await db.mealRemarks.toArray())
        .filter((row) => row.deletedAt === null)
        .map(({ id, label, conflictKind }) => [id, label, conflictKind]);

    it("is one version or the other, never both", async () => {
      const { original, copy } = await remarkPair();
      expect(
        resolutionChoices({ table: "mealRemarks", row: copy, original }),
      ).toEqual(["keepCurrent", "keepOther"]);
      expect(await resolve("mealRemarks", copy.id, "keepBoth")).toBe(false);

      await resolve("mealRemarks", copy.id, "keepOther");
      expect(await live()).toEqual([[original.id, "8 personnes", null]]);
    });

    it("comes back in its own row when the one in place was taken out since", async () => {
      const { original, copy } = await remarkPair(AT);
      await resolve("mealRemarks", copy.id, "keep");
      expect(await live()).toEqual([[original.id, "8 personnes", null]]);
    });
  });

  it("writes nothing when the conflict was sorted meanwhile", async () => {
    const { copy } = await dishPair();
    await resolve("dishes", copy.id, "keepCurrent");
    const before = await listPendingMutations(db);

    // The same choice made in another tab, a second time.
    expect(await resolve("dishes", copy.id, "keepOther")).toBe(false);
    expect(await listPendingMutations(db)).toEqual(before);
  });

  it("writes nothing when the choice no longer applies", async () => {
    const { original, copy } = await dishPair();
    // The dish in place was deleted since: there is nothing to carry over to.
    await db.dishes.update(original.id, { deletedAt: AT });

    expect(await resolve("dishes", copy.id, "keepOther")).toBe(false);
    expect(await listPendingMutations(db)).toEqual([]);
  });
});

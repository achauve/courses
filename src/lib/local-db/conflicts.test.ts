import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { newId } from "@/lib/model/ids";
import { newRowDefaults } from "@/lib/model/schema";

import { countConflicts, listConflicts } from "./conflicts";
import type { LocalDb } from "./db";
import { storeMembers } from "./meta";
import { createTestDb } from "./testing";

const BOB = "b0b00000-0000-4000-8000-000000000002";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

const copyOf = (original: string, at: string) => ({
  conflictOf: original,
  conflictKind: "edit" as const,
  conflictBy: BOB,
  conflictAt: at,
});

const keptAgainstDeletion = (at: string) => ({
  conflictOf: null,
  conflictKind: "delete" as const,
  conflictBy: BOB,
  conflictAt: at,
});

describe("conflicts to sort", () => {
  it("are none in a database without a mention", async () => {
    await db.dishes.add({
      ...newRowDefaults(),
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    });

    expect(await countConflicts(db)).toBe(0);
    expect(await listConflicts(db)).toEqual([]);
  });

  it("are the copies and the rows kept against a deletion, in every table, most recent first", async () => {
    const dish = {
      ...newRowDefaults(),
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    const copy = {
      ...dish,
      id: newId(),
      name: "Gratin de pommes de terre",
      ...copyOf(dish.id, "2026-12-19T18:42:00.000Z"),
    };
    const store = {
      ...newRowDefaults(),
      id: newId(),
      label: "Marché",
      position: 1,
      ...keptAgainstDeletion("2026-12-20T09:00:00.000Z"),
    };
    await db.dishes.bulkAdd([dish, copy]);
    await db.stores.add(store);

    expect(await countConflicts(db)).toBe(2);
    expect(await listConflicts(db)).toEqual([
      {
        table: "stores",
        kind: "delete",
        row: store,
        original: null,
        by: BOB,
        byName: null,
        at: "2026-12-20T09:00:00.000Z",
      },
      {
        table: "dishes",
        kind: "edit",
        row: copy,
        original: dish,
        by: BOB,
        byName: null,
        at: "2026-12-19T18:42:00.000Z",
      },
    ]);
  });

  it("name their author once a pull has told who they are", async () => {
    const dish = {
      ...newRowDefaults(),
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    await db.dishes.bulkAdd([
      dish,
      {
        ...dish,
        id: newId(),
        name: "Gratin de mamie",
        ...copyOf(dish.id, "2026-12-19T18:42:00.000Z"),
      },
    ]);
    await storeMembers(db, [{ id: BOB, displayName: "Bob" }]);
    // A name is never forgotten, even when a pull no longer sends it.
    await storeMembers(db, [
      { id: "a11ce000-0000-4000-8000-000000000001", displayName: "Alice" },
    ]);

    expect(await listConflicts(db)).toMatchObject([{ by: BOB, byName: "Bob" }]);
  });

  it("no longer count a row once it is sorted", async () => {
    const dish = {
      ...newRowDefaults(),
      id: newId(),
      name: "Gratin",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
    };
    const copy = {
      ...dish,
      id: newId(),
      name: "Autre nom",
      ...copyOf(dish.id, "2026-12-19T18:42:00.000Z"),
    };
    const kept = {
      ...dish,
      id: newId(),
      ...keptAgainstDeletion("2026-12-19T19:00:00.000Z"),
    };
    await db.dishes.bulkAdd([dish, copy, kept]);
    expect(await countConflicts(db)).toBe(2);

    // "Delete this version": the copy is deleted.
    await db.dishes.update(copy.id, { deletedAt: "2026-12-20T08:00:00.000Z" });
    // "Keep": the mention is removed.
    await db.dishes.update(kept.id, {
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });

    expect(await countConflicts(db)).toBe(0);
    expect(await listConflicts(db)).toEqual([]);
  });

  it("still list a copy whose original this device does not have", async () => {
    const copy = {
      ...newRowDefaults(),
      id: newId(),
      name: "Orpheline",
      recipeUrl: null,
      course: "main" as const,
      defaultStoreId: null,
      mergedInto: null,
      ...copyOf(newId(), "2026-12-19T18:42:00.000Z"),
    };
    await db.dishes.add(copy);

    expect(await listConflicts(db)).toMatchObject([
      { kind: "edit", row: { id: copy.id }, original: null },
    ]);
  });
});

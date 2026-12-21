import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  INITIAL_CATEGORIES,
  RETIRED_INITIAL_CATEGORIES,
} from "@/lib/model/initial-data";
import { newRowDefaults } from "@/lib/model/schema";
import { ROW_SCHEMAS } from "@/lib/model/schema";

import { createLocalDb, type LocalDb } from "./db";
import { installInitialData, loadDemoData } from "./init";
import { countPendingMutations } from "./mutations";
import { createLocalStore } from "./store";
import { createTestDb } from "./testing";

let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
  installInitialData(db);
});

afterEach(async () => {
  await db.delete();
});

/** The same database as the application finds it at its next launch. */
async function reopen(): Promise<LocalDb> {
  db.close();
  db = createLocalDb(db.name);
  installInitialData(db);
  return db;
}

describe("first launch", () => {
  it("starts with the initial categories, before any other read", async () => {
    const categories = await db.categories.toArray();

    expect(categories.map((category) => category.label).sort()).toEqual([
      "Froid",
      "Rapide",
    ]);
    expect(categories.map((category) => category.id).sort()).toEqual(
      INITIAL_CATEGORIES.map((category) => category.id).sort(),
    );
    for (const category of categories) {
      expect(ROW_SCHEMAS.categories.parse(category)).toEqual(category);
    }
  });

  it("queues nothing for them: the server has the same ones", async () => {
    await db.categories.count();
    expect(await countPendingMutations(db)).toBe(0);
  });
});

describe("next launches", () => {
  it("does not add the categories twice", async () => {
    await db.categories.count();
    await reopen();
    expect(await db.categories.count()).toBe(2);
  });

  it("leaves alone what the household renamed or deleted", async () => {
    const [quick, cold] = INITIAL_CATEGORIES;
    const store = createLocalStore(db);
    await store.categories.rename(quick.id, "Express");
    await store.categories.remove(cold.id);

    await reopen();

    expect((await db.categories.get(quick.id))?.label).toBe("Express");
    expect((await db.categories.get(cold.id))?.deletedAt).not.toBeNull();
    expect(await db.categories.count()).toBe(2);
  });

  it("leaves Normal and Long to the server, on a device that had them", async () => {
    // Received before they left the starting set: the household may have
    // made them its own, and only the server knows (migration 0007).
    await db.categories.bulkAdd(
      RETIRED_INITIAL_CATEGORIES.map(({ id, label, color, icon }) => ({
        ...newRowDefaults(),
        id,
        label,
        color,
        icon,
        serverVersion: 3,
      })),
    );

    await reopen();

    expect(
      (await db.categories.toArray())
        .filter((row) => row.deletedAt === null)
        .map((row) => row.label)
        .sort(),
    ).toEqual(["Froid", "Long", "Normal", "Rapide"]);
    expect(await countPendingMutations(db)).toBe(0);
  });
});

describe("demo data", () => {
  it("fills an empty database without queuing anything", async () => {
    expect(await loadDemoData(db)).toBe(true);

    expect(await db.dishes.count()).toBe(11);
    expect(await db.stores.count()).toBe(3);
    expect(await db.categories.count()).toBe(4);
    expect(await countPendingMutations(db)).toBe(0);
  });

  it("does nothing once there is a dish", async () => {
    await createLocalStore(db).dishes.save({
      name: "Dahl",
      categoryIds: [],
      ingredients: [],
    });

    expect(await loadDemoData(db)).toBe(false);
    expect(await db.dishes.count()).toBe(1);
  });
});

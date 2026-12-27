import Dexie from "dexie";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { buildDemoData } from "@/lib/model/demo-data";
import { householdSettingsId, shoppingDishId } from "@/lib/model/ids";
import { EVERY_INITIAL_CATEGORY } from "@/lib/model/initial-data";
import { ROW_SCHEMAS } from "@/lib/model/schema";
import { buildShoppingList } from "@/lib/model/shopping-list";
import {
  TABLES,
  TABLE_NAMES,
  allColumns,
  dexieStores,
  type ColumnDef,
} from "@/lib/model/tables";

import { FIRST_TABLES, META_STORE, MUTATIONS_STORE, type LocalDb } from "./db";
import { REREAD_FROM, readPullFrom } from "./meta";
import { seedLocalDb } from "./seed";
import { createTestDb } from "./testing";

const START = "2026-12-21";

/** Store definitions of the first schema, as an older version declared it. */
function firstStores(suffix = ""): Record<string, string> {
  const stores = dexieStores();
  return Object.fromEntries(
    FIRST_TABLES.map((table) => [table, `${stores[table]}${suffix}`]),
  );
}
let db: LocalDb;

beforeEach(() => {
  db = createTestDb();
});

afterEach(async () => {
  await db.delete();
});

describe("local database schema", () => {
  it("has one store per catalogue table, keyed by id, the queue and the sync memory", async () => {
    await db.open();
    expect(db.tables.map((table) => table.name).sort()).toEqual(
      [...TABLE_NAMES, MUTATIONS_STORE, META_STORE].sort(),
    );
    for (const table of TABLE_NAMES) {
      expect(db.table(table).schema.primKey.name, table).toBe("id");
    }
  });

  it("indexes exactly the columns flagged in the catalogue, and the conflict mention", async () => {
    await db.open();
    for (const table of TABLE_NAMES) {
      const columns: Record<string, ColumnDef> = TABLES[table].columns;
      const expected = [
        ...Object.keys(columns).filter((name) => columns[name].indexed),
        "conflictKind",
      ];
      const actual = db.table(table).schema.indexes.map((index) => index.name);
      expect(actual.sort(), table).toEqual(expected.sort());
      // An index on an unknown column would be silently useless.
      for (const name of actual)
        expect(Object.keys(allColumns(table))).toContain(name);
    }
  });

  it("keeps the queue in insertion order, with unique mutation identifiers", async () => {
    await db.open();
    const { primKey, indexes } = db.mutations.schema;
    expect(primKey).toMatchObject({ name: "seq", auto: true });
    expect(indexes.find((index) => index.name === "id")?.unique).toBe(true);
  });

  it("upgrades a version 1 database without losing its rows", async () => {
    const name = db.name;
    const data = buildDemoData(START);
    const v1 = new Dexie(name);
    v1.version(1).stores(firstStores());
    await v1.table("dishes").bulkAdd(data.dishes);
    v1.close();

    expect(await db.dishes.count()).toBe(data.dishes.length);
    expect(await db.mutations.count()).toBe(0);
  });

  it("upgrades a version 2 database: rows, queue and what its mutations knew", async () => {
    const name = db.name;
    const data = buildDemoData(START);
    const v2 = new Dexie(name);
    v2.version(1).stores(firstStores());
    v2.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    await v2.table("dishes").bulkAdd(data.dishes);
    await v2.table(MUTATIONS_STORE).add({
      id: "00000000-0000-4000-8000-000000000001",
      batchId: "00000000-0000-4000-8000-000000000002",
      table: "dishes",
      rowId: data.dishes[0]!.id,
      type: "update",
      fields: { name: "Renommé" },
      baseVersion: 12,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    v2.close();

    expect(await db.dishes.count()).toBe(data.dishes.length);
    // A mutation queued before the sync engine existed is kept, and is not
    // taken for better informed than it was.
    expect(await db.mutations.toArray()).toMatchObject([
      { fields: { name: "Renommé" }, baseVersion: 12, knownVersion: 12 },
    ]);
    expect(await db.meta.count()).toBe(0);
  });
});

describe("hue and pictogram of the categories (version 4)", () => {
  it("gives them to the categories and to the creations still queued", async () => {
    const name = db.name;
    const v3 = new Dexie(name);
    v3.version(1).stores(firstStores());
    v3.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v3.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    const unstyled = (id: string, label: string, deletedAt: string | null) => ({
      id,
      label,
      createdAt: null,
      updatedAt: null,
      serverVersion: null,
      deletedAt,
      conflictOf: null,
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });
    const veggie = "00000000-0000-4000-8000-0000000000a1";
    const gone = "00000000-0000-4000-8000-0000000000a2";
    await v3.table("categories").bulkAdd([
      unstyled(gone, "Ancienne", "2026-12-01T08:00:00.000Z"),
      unstyled(veggie, "Végé", null),
      // The four of the starting set at the time.
      ...EVERY_INITIAL_CATEGORY.map(({ id, label }) =>
        unstyled(id, label, null),
      ),
    ]);
    await v3.table(MUTATIONS_STORE).add({
      id: "00000000-0000-4000-8000-000000000001",
      batchId: "00000000-0000-4000-8000-000000000002",
      table: "categories",
      rowId: veggie,
      type: "create",
      fields: { label: "Végé" },
      baseVersion: 0,
      knownVersion: 0,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    v3.close();

    // The initial ones get the hue and pictogram of the mockups; the
    // household's own get a hue left free, without pictogram.
    const styles = Object.fromEntries(
      (await db.categories.toArray()).map((row) => [
        row.label,
        [row.color, row.icon],
      ]),
    );
    expect(styles).toEqual({
      Rapide: ["honey", "zap"],
      Normal: ["sand", "clock"],
      Long: ["clay", "hourglass"],
      Froid: ["sky", "snowflake"],
      Végé: ["sage", null],
      Ancienne: ["plum", null],
    });
    for (const row of await db.categories.toArray()) {
      expect(ROW_SCHEMAS.categories.safeParse(row).success).toBe(true);
    }
    // The server would refuse the creation without its hue.
    expect(await db.mutations.toArray()).toMatchObject([
      { fields: { label: "Végé", color: "sage", icon: null } },
    ]);
  });
});

describe("free text entries of the meals (version 5)", () => {
  it("adds their store to a version 4 database, which keeps everything else", async () => {
    const name = db.name;
    const data = buildDemoData(START);
    const v4 = new Dexie(name);
    v4.version(1).stores(firstStores());
    v4.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v4.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v4.version(4).stores({});
    await v4.table("mealDishes").bulkAdd(data.mealDishes);
    await v4.table(META_STORE).put({ key: "cursor", value: 42 });
    v4.close();

    expect(await db.mealDishes.count()).toBe(data.mealDishes.length);
    expect(await db.mealNotes.count()).toBe(0);
    expect(db.mealNotes.schema.indexes.map((index) => index.name)).toEqual([
      "date",
      "conflictKind",
    ]);
  });
});

describe("state of the dishes without ingredient in the list (version 6)", () => {
  /** A database as the previous version of the application left it. */
  async function openVersion5(name: string) {
    const v5 = new Dexie(name);
    v5.version(1).stores(firstStores());
    v5.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v5.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v5.version(4).stores({});
    v5.version(5).stores({ mealNotes: "id, date, conflictKind" });
    return v5;
  }

  it("adds their store and keeps the rows, the queue and the device", async () => {
    const data = buildDemoData(START);
    const v5 = await openVersion5(db.name);
    await v5.table("mealDishes").bulkAdd(data.mealDishes);
    await v5.table(MUTATIONS_STORE).add({ id: "queued", rowId: "row" });
    await v5.table(META_STORE).put({ key: "deviceId", value: "device" });
    v5.close();

    expect(await db.mealDishes.count()).toBe(data.mealDishes.length);
    expect(await db.mutations.count()).toBe(1);
    expect(await db.meta.get("deviceId")).toEqual({
      key: "deviceId",
      value: "device",
    });
    expect(await db.shoppingDishes.count()).toBe(0);
    expect(db.shoppingDishes.schema.indexes.map((index) => index.name)).toEqual(
      ["mealDishId", "conflictKind"],
    );
  });

  it("reads everything again from the beginning, to receive the rows the previous version left out", async () => {
    const v5 = await openVersion5(db.name);
    await v5.table(META_STORE).put({ key: "cursor", value: 42 });
    v5.close();

    // The cursor stays: it is what the gestures say the device knows.
    expect(await db.meta.get("cursor")).toEqual({ key: "cursor", value: 42 });
    expect(await readPullFrom(db)).toBe(0);
  });

  it("has nothing to read again on a device that never pulled", async () => {
    const v5 = await openVersion5(db.name);
    v5.close();

    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
    expect(await readPullFrom(db)).toBe(0);
  });
});

describe("the link of a dish to its recipe (version 7)", () => {
  /** A version 6 database, as the previous version of the application left it. */
  function openVersion6(name: string): Dexie {
    const v6 = new Dexie(name);
    v6.version(1).stores(firstStores());
    v6.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v6.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v6.version(4).stores({});
    v6.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v6.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    return v6;
  }

  const queued = (
    type: "create" | "update",
    rowId: string,
    fields: Record<string, unknown>,
  ) => ({
    id: crypto.randomUUID(),
    batchId: crypto.randomUUID(),
    table: "dishes",
    rowId,
    type,
    fields,
    baseVersion: type === "create" ? 0 : 3,
    knownVersion: 3,
    actedAt: "2026-12-19T18:42:00.000Z",
  });

  it("gives none to the dishes and creations of before, and reads the server again", async () => {
    const name = db.name;
    const v6 = openVersion6(name);
    // The previous version dropped the link from what the server sent.
    const synced = "00000000-0000-4000-8000-0000000000d1";
    const created = "00000000-0000-4000-8000-0000000000d2";
    await v6.table("dishes").add({
      id: synced,
      name: "Tajine",
      createdAt: "2026-12-01T08:00:00.000Z",
      updatedAt: "2026-12-01T08:00:00.000Z",
      serverVersion: 3,
      deletedAt: null,
      conflictOf: null,
      conflictKind: null,
      conflictBy: null,
      conflictAt: null,
    });
    await v6
      .table(MUTATIONS_STORE)
      .bulkAdd([
        queued("update", synced, { name: "Tajine aux olives" }),
        queued("create", created, { name: "Curry" }),
      ]);
    await v6.table(META_STORE).put({ key: "cursor", value: 3 });
    v6.close();

    const dish = await db.dishes.get(synced);
    expect(dish?.recipeUrl).toBeNull();
    expect(ROW_SCHEMAS.dishes.safeParse(dish).success).toBe(true);
    // The change of before sends no link: the server keeps the one it has.
    expect(await db.mutations.toArray()).toMatchObject([
      { type: "update", fields: { name: "Tajine aux olives" } },
      { type: "create", fields: { name: "Curry", recipeUrl: null } },
    ]);
    const [update] = await db.mutations.toArray();
    expect(update.fields).not.toHaveProperty("recipeUrl");
    // The links missed come back with a reading of the server from the
    // start; the cursor keeps saying what the device knew.
    expect(await readPullFrom(db)).toBe(0);
    expect(await db.meta.get("cursor")).toEqual({ key: "cursor", value: 3 });
  });

  it("reads nothing again on a device that never synced", async () => {
    const v6 = openVersion6(db.name);
    await v6.table("dishes").count();
    v6.close();

    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
  });
});

describe("the course of a dish (version 8)", () => {
  it("makes mains of the dishes and creations of before, and reads the server again", async () => {
    const v7 = new Dexie(db.name);
    v7.version(1).stores(firstStores());
    v7.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v7.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v7.version(4).stores({});
    v7.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v7.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v7.version(7).stores({});
    const synced = "00000000-0000-4000-8000-0000000000e1";
    const created = "00000000-0000-4000-8000-0000000000e2";
    await v7.table("dishes").add({
      ...synced3,
      id: synced,
      name: "Tarte Tatin",
      recipeUrl: null,
    });
    const queued = (
      type: "create" | "update",
      rowId: string,
      fields: Record<string, unknown>,
    ) => ({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "dishes",
      rowId,
      type,
      fields,
      baseVersion: type === "create" ? 0 : 3,
      knownVersion: 3,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    await v7
      .table(MUTATIONS_STORE)
      .bulkAdd([
        queued("update", synced, { name: "Tarte Tatin maison" }),
        queued("create", created, { name: "Soupe", recipeUrl: null }),
      ]);
    await v7.table(META_STORE).put({ key: "cursor", value: 3 });
    v7.close();

    const dish = await db.dishes.get(synced);
    expect(dish?.course).toBe("main");
    expect(ROW_SCHEMAS.dishes.safeParse(dish).success).toBe(true);
    const [update, create] = await db.mutations.toArray();
    // The change of before says nothing of the course: the server keeps it.
    expect(update.fields).toEqual({ name: "Tarte Tatin maison" });
    expect(create.fields).toEqual({
      name: "Soupe",
      recipeUrl: null,
      course: "main",
      // Versions 10 and 17, on the way (tickets #124 and #275).
      defaultStoreId: null,
      mergedInto: null,
    });
    expect(await readPullFrom(db)).toBe(0);
    expect(await db.meta.get("cursor")).toEqual({ key: "cursor", value: 3 });
  });
});

describe("the default store (version 9)", () => {
  it("adds the settings, leaves the dish lines of before not moved by hand, and reads the server again", async () => {
    const v8 = new Dexie(db.name);
    v8.version(1).stores(firstStores());
    v8.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v8.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v8.version(4).stores({});
    v8.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v8.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v8.version(7).stores({});
    v8.version(8).stores({});
    const mealDish = "00000000-0000-4000-8000-0000000000f1";
    const other = "00000000-0000-4000-8000-0000000000f2";
    const store = "00000000-0000-4000-8000-0000000000f3";
    const moved = {
      ...synced3,
      id: shoppingDishId(mealDish),
      mealDishId: mealDish,
      storeId: store,
      checked: false,
      checkedAt: null,
    };
    await v8.table("shoppingDishes").add(moved);
    const queued = (
      type: "create" | "update",
      rowId: string,
      fields: Record<string, unknown>,
    ) => ({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "shoppingDishes",
      rowId,
      type,
      fields,
      baseVersion: type === "create" ? 0 : 3,
      knownVersion: 3,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    await v8.table(MUTATIONS_STORE).bulkAdd([
      queued("update", moved.id, { checked: true, checkedAt: NOW }),
      queued("create", shoppingDishId(other), {
        mealDishId: other,
        storeId: null,
        checked: true,
        checkedAt: NOW,
      }),
    ]);
    await v8.table(META_STORE).put({ key: "cursor", value: 3 });
    v8.close();

    const row = await db.shoppingDishes.get(moved.id);
    // Moved by the version of before: its store keeps it there.
    expect(row).toMatchObject({ storeId: store, storeOverridden: false });
    expect(ROW_SCHEMAS.shoppingDishes.safeParse(row).success).toBe(true);
    expect(await db.householdSettings.count()).toBe(0);
    const [update, create] = await db.mutations.toArray();
    expect(update.fields).toEqual({ checked: true, checkedAt: NOW });
    expect(create.fields).toEqual({
      mealDishId: other,
      storeId: null,
      storeOverridden: false,
      checked: true,
      checkedAt: NOW,
      // Version 12.
      notUrgent: null,
      notUrgentAt: null,
      // Version 14.
      removed: null,
      removedAt: null,
    });
    expect(await readPullFrom(db)).toBe(0);
    expect(await db.meta.get("cursor")).toEqual({ key: "cursor", value: 3 });
  });
});

describe("the store of a dish (version 10)", () => {
  it("gives no store to the dishes and creations of before, and reads the server again", async () => {
    const v9 = new Dexie(db.name);
    v9.version(1).stores(firstStores());
    v9.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v9.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v9.version(4).stores({});
    v9.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v9.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v9.version(7).stores({});
    v9.version(8).stores({});
    v9.version(9).stores({
      householdSettings: `${dexieStores().householdSettings}, conflictKind`,
    });
    const synced = "00000000-0000-4000-8000-0000000000d1";
    const created = "00000000-0000-4000-8000-0000000000d2";
    await v9.table("dishes").add({
      ...synced3,
      id: synced,
      name: "Pizza",
      recipeUrl: null,
      course: "main",
    });
    const queued = (
      type: "create" | "update",
      rowId: string,
      fields: Record<string, unknown>,
    ) => ({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "dishes",
      rowId,
      type,
      fields,
      baseVersion: type === "create" ? 0 : 3,
      knownVersion: 3,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    await v9.table(MUTATIONS_STORE).bulkAdd([
      queued("update", synced, { name: "Pizza maison" }),
      queued("create", created, {
        name: "Sushis",
        recipeUrl: null,
        course: "main",
      }),
    ]);
    await v9.table(META_STORE).put({ key: "cursor", value: 3 });
    v9.close();

    const dish = await db.dishes.get(synced);
    expect(dish?.defaultStoreId).toBeNull();
    expect(ROW_SCHEMAS.dishes.safeParse(dish).success).toBe(true);
    const [update, create] = await db.mutations.toArray();
    // The change of before says nothing of the store: the server keeps it.
    expect(update.fields).toEqual({ name: "Pizza maison" });
    expect(create.fields).toEqual({
      name: "Sushis",
      recipeUrl: null,
      course: "main",
      defaultStoreId: null,
      // Version 17, on the way (ticket #275).
      mergedInto: null,
    });
    expect(await readPullFrom(db)).toBe(0);
    expect(await db.meta.get("cursor")).toEqual({ key: "cursor", value: 3 });
  });
});

describe("the length of the period (version 11)", () => {
  it("gives no length to the settings and their creation of before, and reads the server again", async () => {
    const v10 = new Dexie(db.name);
    v10.version(1).stores(firstStores());
    v10.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v10.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v10.version(4).stores({});
    v10.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v10.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v10.version(7).stores({});
    v10.version(8).stores({});
    v10.version(9).stores({
      householdSettings: `${dexieStores().householdSettings}, conflictKind`,
    });
    v10.version(10).stores({});
    const settings = householdSettingsId();
    const store = "00000000-0000-4000-8000-0000000000c1";
    await v10.table("householdSettings").add({
      ...synced3,
      id: settings,
      defaultStoreId: store,
      defaultStoreChosenAt: NOW,
    });
    await v10.table(MUTATIONS_STORE).add({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "householdSettings",
      rowId: settings,
      type: "create",
      fields: { defaultStoreId: store, defaultStoreChosenAt: NOW },
      baseVersion: 0,
      knownVersion: 3,
      actedAt: NOW,
    });
    await v10.table(META_STORE).put({ key: "cursor", value: 3 });
    v10.close();

    const row = await db.householdSettings.get(settings);
    expect(row).toMatchObject({
      defaultStoreId: store,
      planLength: null,
      planLengthChosenAt: null,
    });
    expect(ROW_SCHEMAS.householdSettings.safeParse(row).success).toBe(true);
    // The creation now says nothing of the length: the server keeps its own.
    const [create] = await db.mutations.toArray();
    expect(create.fields).toEqual({
      planLength: null,
      planLengthChosenAt: null,
      defaultStoreId: store,
      defaultStoreChosenAt: NOW,
    });
    expect(await readPullFrom(db)).toBe(0);
  });
});

describe("the order and « pas urgent » of the list (version 12)", () => {
  it("adds the two tables, gives no mark to the states and creations of before, and reads the server again", async () => {
    const v11 = new Dexie(db.name);
    v11.version(1).stores(firstStores());
    v11.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v11.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v11.version(4).stores({});
    v11.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v11.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v11.version(7).stores({});
    v11.version(8).stores({});
    v11.version(9).stores({
      householdSettings: `${dexieStores().householdSettings}, conflictKind`,
    });
    v11.version(10).stores({});
    v11.version(11).stores({});
    const item = "00000000-0000-4000-8000-0000000000a1";
    const manual = {
      kind: "manual",
      label: "Article",
      mealDishId: null,
      dishIngredientId: null,
      storeId: null,
      storeOverridden: false,
      checked: true,
      checkedAt: NOW,
    };
    await v11.table("shoppingItems").add({ ...synced3, id: item, ...manual });
    await v11.table(MUTATIONS_STORE).add({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "shoppingItems",
      rowId: item,
      type: "create",
      fields: manual,
      baseVersion: 0,
      knownVersion: 3,
      actedAt: NOW,
    });
    await v11.table(META_STORE).put({ key: "cursor", value: 3 });
    v11.close();

    const row = await db.shoppingItems.get(item);
    expect(row).toMatchObject({ notUrgent: null, notUrgentAt: null });
    expect(ROW_SCHEMAS.shoppingItems.safeParse(row).success).toBe(true);
    // The creation says nothing of the mark: the server keeps its own.
    const [create] = await db.mutations.toArray();
    expect(create.fields).toEqual({
      // Version 14.
      removed: null,
      removedAt: null,
      notUrgent: null,
      notUrgentAt: null,
      ...manual,
    });
    expect(await db.shoppingPlaces.count()).toBe(0);
    expect(await db.shoppingOrders.count()).toBe(0);
    expect(await readPullFrom(db)).toBe(0);
  });
});

describe("the order of creation of meal dishes and shopping items (version 13)", () => {
  /** A database of version 12, as the previous version left it. */
  function version12(): Dexie {
    const v12 = new Dexie(db.name);
    v12.version(1).stores(firstStores());
    v12.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v12.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v12.version(4).stores({});
    v12.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v12.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v12.version(7).stores({});
    v12.version(8).stores({});
    v12.version(9).stores({
      householdSettings: `${dexieStores().householdSettings}, conflictKind`,
    });
    v12.version(10).stores({});
    v12.version(11).stores({});
    v12.version(12).stores({
      shoppingPlaces: `${dexieStores().shoppingPlaces}, conflictKind`,
      shoppingOrders: `${dexieStores().shoppingOrders}, conflictKind`,
    });
    return v12;
  }

  const item = "00000000-0000-4000-8000-0000000000a2";
  const manual = {
    kind: "manual",
    label: "Article",
    mealDishId: null,
    dishIngredientId: null,
    storeId: null,
    storeOverridden: false,
    checked: false,
    checkedAt: null,
    notUrgent: null,
    notUrgentAt: null,
  };

  it("keeps the rows of before as they are, valid, and reads the server again", async () => {
    const v12 = version12();
    await v12.table("shoppingItems").add({ ...synced3, id: item, ...manual });
    await v12.table(META_STORE).put({ key: "cursor", value: 3 });
    v12.close();

    const row = await db.shoppingItems.get(item);
    // Version 14 adds an empty mark of removal, nothing else.
    expect(row).toEqual({
      ...synced3,
      id: item,
      ...manual,
      removed: null,
      removedAt: null,
    });
    expect(ROW_SCHEMAS.shoppingItems.safeParse(row).success).toBe(true);
    expect(await readPullFrom(db)).toBe(0);
  });

  it("reads nothing again on a device that never synchronised", async () => {
    const v12 = version12();
    await v12.table("shoppingItems").add({ ...synced3, id: item, ...manual });
    v12.close();

    expect(await db.shoppingItems.count()).toBe(1);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
  });
});

describe("an article of the menu taken out of the list (version 14)", () => {
  /** A database of version 13, as the previous version left it. */
  function version13(): Dexie {
    const v13 = new Dexie(db.name);
    v13.version(1).stores(firstStores());
    v13.version(2).stores({ [MUTATIONS_STORE]: "++seq, &id, rowId, batchId" });
    v13.version(3).stores({
      ...firstStores(", conflictKind"),
      [META_STORE]: "key",
    });
    v13.version(4).stores({});
    v13.version(5).stores({ mealNotes: "id, date, conflictKind" });
    v13.version(6).stores({
      shoppingDishes: `${dexieStores().shoppingDishes}, conflictKind`,
    });
    v13.version(7).stores({});
    v13.version(8).stores({});
    v13.version(9).stores({
      householdSettings: `${dexieStores().householdSettings}, conflictKind`,
    });
    v13.version(10).stores({});
    v13.version(11).stores({});
    v13.version(12).stores({
      shoppingPlaces: `${dexieStores().shoppingPlaces}, conflictKind`,
      shoppingOrders: `${dexieStores().shoppingOrders}, conflictKind`,
    });
    v13.version(13).stores({});
    return v13;
  }

  const meal = "00000000-0000-4000-8000-0000000000d1";
  const dishState = {
    mealDishId: meal,
    storeId: null,
    storeOverridden: false,
    checked: true,
    checkedAt: NOW,
    notUrgent: null,
    notUrgentAt: null,
  };

  it("gives no mark to the states and creations of before, and reads the server again", async () => {
    const v13 = version13();
    const id = shoppingDishId(meal);
    await v13.table("shoppingDishes").add({ ...synced3, id, ...dishState });
    await v13.table(MUTATIONS_STORE).add({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "shoppingDishes",
      rowId: id,
      type: "create",
      fields: dishState,
      baseVersion: 0,
      knownVersion: 3,
      actedAt: NOW,
    });
    await v13.table(META_STORE).put({ key: "cursor", value: 3 });
    v13.close();

    const row = await db.shoppingDishes.get(id);
    expect(row).toEqual({
      ...synced3,
      id,
      ...dishState,
      removed: null,
      removedAt: null,
    });
    expect(ROW_SCHEMAS.shoppingDishes.safeParse(row).success).toBe(true);
    // The creation says nothing of the mark: the server keeps its own.
    const [create] = await db.mutations.toArray();
    expect(create.fields).toEqual({
      removed: null,
      removedAt: null,
      ...dishState,
    });
    expect(await readPullFrom(db)).toBe(0);
  });

  it("reads nothing again on a device that never synchronised", async () => {
    const v13 = version13();
    const id = shoppingDishId(meal);
    await v13.table("shoppingDishes").add({ ...synced3, id, ...dishState });
    v13.close();

    expect(await db.shoppingDishes.count()).toBe(1);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
  });
});

describe("the regular items (version 15)", () => {
  /** A database of version 14: its tables and the pull position. */
  async function version14(cursor?: number): Promise<void> {
    const v14 = new Dexie(db.name);
    const before: Partial<ReturnType<typeof dexieStores>> = dexieStores();
    delete before.regularItems;
    v14.version(14).stores({
      ...Object.fromEntries(
        Object.entries(before).map(([table, schema]) => [
          table,
          `${schema}, conflictKind`,
        ]),
      ),
      [MUTATIONS_STORE]: "++seq, &id, rowId, batchId",
      [META_STORE]: "key",
    });
    await v14.open();
    if (cursor !== undefined) {
      await v14.table(META_STORE).put({ key: "cursor", value: cursor });
    }
    v14.close();
  }

  it("adds the table, and reads the server again to receive the rows left out before", async () => {
    await version14(3);
    expect(await db.regularItems.count()).toBe(0);
    expect(await readPullFrom(db)).toBe(0);
  });

  it("reads nothing again on a device that never synchronised", async () => {
    await version14();
    expect(await db.regularItems.count()).toBe(0);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
  });
});

describe("the notes of the meals (version 16)", () => {
  /** A database of version 15: its tables and the pull position. */
  async function version15(cursor?: number): Promise<void> {
    const v15 = new Dexie(db.name);
    const before: Partial<ReturnType<typeof dexieStores>> = dexieStores();
    delete before.mealRemarks;
    v15.version(15).stores({
      ...Object.fromEntries(
        Object.entries(before).map(([table, schema]) => [
          table,
          `${schema}, conflictKind`,
        ]),
      ),
      [MUTATIONS_STORE]: "++seq, &id, rowId, batchId",
      [META_STORE]: "key",
    });
    await v15.open();
    if (cursor !== undefined) {
      await v15.table(META_STORE).put({ key: "cursor", value: cursor });
    }
    v15.close();
  }

  it("adds the table, and reads the server again to receive the rows left out before", async () => {
    await version15(3);
    expect(await db.mealRemarks.count()).toBe(0);
    expect(await readPullFrom(db)).toBe(0);
  });

  it("reads nothing again on a device that never synchronised", async () => {
    await version15();
    expect(await db.mealRemarks.count()).toBe(0);
    expect(await db.meta.get(REREAD_FROM)).toBeUndefined();
  });
});

describe("the merged dishes (version 17)", () => {
  it("merges no dish nor creation of before, and reads the server again", async () => {
    const v16 = new Dexie(db.name);
    v16.version(16).stores({
      ...Object.fromEntries(
        Object.entries(dexieStores()).map(([table, schema]) => [
          table,
          `${schema}, conflictKind`,
        ]),
      ),
      [MUTATIONS_STORE]: "++seq, &id, rowId, batchId",
      [META_STORE]: "key",
    });
    const synced = "00000000-0000-4000-8000-0000000000d1";
    const before = { recipeUrl: null, course: "main", defaultStoreId: null };
    await v16
      .table("dishes")
      .add({ ...synced3, ...before, id: synced, name: "Pizza" });
    const queued = (type: "create" | "update", fields: object) => ({
      id: crypto.randomUUID(),
      batchId: crypto.randomUUID(),
      table: "dishes",
      rowId: type === "create" ? crypto.randomUUID() : synced,
      type,
      fields,
      baseVersion: type === "create" ? 0 : 3,
      knownVersion: 3,
      actedAt: "2026-12-19T18:42:00.000Z",
    });
    await v16
      .table(MUTATIONS_STORE)
      .bulkAdd([
        queued("update", { name: "Pizza maison" }),
        queued("create", { ...before, name: "Sushis" }),
      ]);
    await v16.table(META_STORE).put({ key: "cursor", value: 3 });
    v16.close();

    const dish = await db.dishes.get(synced);
    expect(dish?.mergedInto).toBeNull();
    expect(ROW_SCHEMAS.dishes.safeParse(dish).success).toBe(true);
    const [update, create] = await db.mutations.toArray();
    // The change of before says nothing of a merge: the server keeps it.
    expect(update.fields).toEqual({ name: "Pizza maison" });
    expect(create.fields).toEqual({
      ...before,
      name: "Sushis",
      mergedInto: null,
    });
    expect(await readPullFrom(db)).toBe(0);
  });
});

const NOW = "2026-12-20T10:00:00.000Z";

/** A dish row as the server sent it, before the columns added later. */
const synced3 = {
  createdAt: "2026-12-01T08:00:00.000Z",
  updatedAt: "2026-12-01T08:00:00.000Z",
  serverVersion: 3,
  deletedAt: null,
  conflictOf: null,
  conflictKind: null,
  conflictBy: null,
  conflictAt: null,
};

describe("local database content", () => {
  it("stores the demo data and reads it back valid and unchanged", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    for (const table of TABLE_NAMES) {
      const rows = await db.table(table).toArray();
      expect(rows, table).toHaveLength(data[table].length);
      for (const row of rows)
        expect(ROW_SCHEMAS[table].parse(row)).toEqual(row);
    }
  });

  it("seeding twice does not duplicate rows", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    await seedLocalDb(db, data);
    expect(await db.dishes.count()).toBe(11);
    expect(await db.mealDishes.count()).toBe(data.mealDishes.length);
  });

  it("queries the week by date and builds the shopping list from local rows", async () => {
    await seedLocalDb(db, buildDemoData(START));
    const week = await db.mealDishes
      .where("date")
      .between(START, "2026-12-27", true, true)
      .toArray();
    expect(week).toHaveLength(10);

    const lines = buildShoppingList(
      {
        dishes: await db.dishes.toArray(),
        dishIngredients: await db.dishIngredients.toArray(),
        mealDishes: week,
        shoppingItems: await db.shoppingItems.toArray(),
      },
      START,
    );
    expect(lines.find((line) => line.label === "Œufs")?.sources).toHaveLength(
      4,
    );
  });

  it("finds the ingredients of a dish through the dishId index", async () => {
    const data = buildDemoData(START);
    await seedLocalDb(db, data);
    const gratin = data.dishes.find(
      (dish) => dish.name === "Gratin dauphinois",
    )!;
    const ingredients = await db.dishIngredients
      .where("dishId")
      .equals(gratin.id)
      .sortBy("position");
    expect(ingredients.map((ingredient) => ingredient.label)).toEqual([
      "Pommes de terre",
      "Crème fraîche",
      "Lait",
      "Ail",
    ]);
  });
});

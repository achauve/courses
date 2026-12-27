import { readdirSync, readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  EVERY_INITIAL_CATEGORY,
  INITIAL_CATEGORIES,
  RETIRED_INITIAL_CATEGORIES,
} from "./initial-data";
import { CATEGORY_COLORS, CATEGORY_ICONS } from "./schema";
import { ROW_SCHEMAS } from "./schema";
import {
  SERVER_ONLY_COLUMNS,
  SYNC_COLUMNS,
  TABLES,
  TABLE_NAMES,
  allColumns,
  serverOnlyColumns,
  togetherWith,
  conflictPolicy,
  gestureTimeColumns,
  gestureTimeOf,
  dexieStores,
  isStartState,
  withoutStartState,
  toSqlName,
  type ColumnDef,
  type TableDef,
} from "./tables";

const tables: Record<string, TableDef> = TABLES;

describe("catalogue and validation schemas", () => {
  it.each(TABLE_NAMES)(
    "%s: the row schema has exactly the catalogue columns",
    (table) => {
      const schemaColumns = Object.keys(ROW_SCHEMAS[table].shape).sort();
      expect(schemaColumns).toEqual(Object.keys(allColumns(table)).sort());
    },
  );

  it.each(TABLE_NAMES)(
    "%s: nullable columns agree with the row schema",
    (table) => {
      const shape: Record<
        string,
        { safeParse: (value: unknown) => { success: boolean } }
      > = ROW_SCHEMAS[table].shape;
      const serverOnly = serverOnlyColumns(table);
      for (const [name, column] of Object.entries(allColumns(table))) {
        // Server-set columns are null on a device until the first synchronisation.
        const expected = serverOnly.includes(name) ? true : column.nullable;
        expect(shape[name].safeParse(null).success, `${table}.${name}`).toBe(
          expected,
        );
      }
    },
  );
});

describe("catalogue structure", () => {
  it("has a column only the server writes, the order of creation, on meal dishes and shopping items only (ticket #158)", () => {
    for (const table of TABLE_NAMES) {
      const extra = serverOnlyColumns(table).filter(
        (name) => !(SERVER_ONLY_COLUMNS as readonly string[]).includes(name),
      );
      expect(extra, table).toEqual(
        table === "mealDishes" || table === "shoppingItems"
          ? ["createdVersion"]
          : [],
      );
      // Never a business column: no device writes it.
      expect(Object.keys(TABLES[table].columns)).not.toContain(
        "createdVersion",
      );
    }
  });

  it("gives a column added later a value its row schema accepts", () => {
    for (const table of TABLE_NAMES) {
      const columns: Record<string, ColumnDef> = tables[table].columns;
      const shape: Record<
        string,
        { safeParse: (value: unknown) => { success: boolean } }
      > = ROW_SCHEMAS[table].shape;
      for (const [name, column] of Object.entries(columns)) {
        if (column.addedLater) {
          expect(
            shape[name].safeParse(column.addedLater.value).success,
            `${table}.${name}`,
          ).toBe(true);
        }
      }
    }
  });

  it("lists tables in dependency order", () => {
    const seen = new Set<string>();
    for (const table of TABLE_NAMES) {
      // A dish may name another dish (ticket #275): its reference is only
      // checked at the end of a transaction.
      seen.add(table);
      const columns: Record<string, ColumnDef> = tables[table].columns;
      for (const column of Object.values(columns)) {
        if (column.references)
          expect(seen, `${table} → ${column.references}`).toContain(
            column.references,
          );
      }
    }
  });

  it("only references and owns known tables and columns", () => {
    for (const table of TABLE_NAMES) {
      const { columns, ownedBy } = tables[table];
      for (const column of Object.values(columns)) {
        if (column.references) expect(TABLE_NAMES).toContain(column.references);
      }
      if (ownedBy) {
        expect(TABLE_NAMES).toContain(ownedBy.table);
        expect(columns[ownedBy.column]?.references).toBe(ownedBy.table);
      }
    }
  });

  it("never lets a business column shadow a sync column", () => {
    for (const table of TABLE_NAMES) {
      for (const column of Object.keys(tables[table].columns)) {
        expect(Object.keys(SYNC_COLUMNS)).not.toContain(column);
      }
    }
  });

  it("maps camelCase columns to snake_case", () => {
    expect(toSqlName("defaultStoreId")).toBe("default_store_id");
    expect(toSqlName("serverVersion")).toBe("server_version");
    expect(toSqlName("label")).toBe("label");
  });
});

describe("conflict policy", () => {
  it("duplicates by default", () => {
    expect(conflictPolicy("dishes", "name")).toBe("duplicate");
    expect(conflictPolicy("shoppingItems", "storeId")).toBe("duplicate");
    expect(conflictPolicy("mealDishes", "deletedAt")).toBe("duplicate");
  });

  it("makes the checked state, « pas urgent » and the removal of an article of the menu in the shopping list, its order, the default store and the length of the period the only exceptions", () => {
    const exceptions = TABLE_NAMES.flatMap((table) =>
      Object.keys(allColumns(table))
        .filter(
          (column) => conflictPolicy(table, column) === "last-gesture-wins",
        )
        .map((column) => `${table}.${column}`),
    );
    expect(exceptions).toEqual([
      "regularItems.position",
      "regularItems.positionChosenAt",
      "shoppingItems.checked",
      "shoppingItems.checkedAt",
      "shoppingItems.notUrgent",
      "shoppingItems.notUrgentAt",
      "shoppingItems.removed",
      "shoppingItems.removedAt",
      "shoppingDishes.checked",
      "shoppingDishes.checkedAt",
      "shoppingDishes.notUrgent",
      "shoppingDishes.notUrgentAt",
      "shoppingDishes.removed",
      "shoppingDishes.removedAt",
      "shoppingPlaces.position",
      "shoppingPlaces.positionChosenAt",
      "shoppingOrders.resetAt",
      "shoppingOrders.resetChosenAt",
      "householdSettings.defaultStoreId",
      "householdSettings.defaultStoreChosenAt",
      "householdSettings.planLength",
      "householdSettings.planLengthChosenAt",
    ]);
  });

  it("gives every last-gesture column the time of its gesture, a timestamp of its own group (ticket #127)", () => {
    for (const table of TABLE_NAMES) {
      const columns = allColumns(table);
      for (const [name, column] of Object.entries(columns)) {
        const time = gestureTimeOf(table, name);
        if (column.conflict !== "last-gesture-wins") {
          expect(column.gestureTime, `${table}.${name}`).toBeUndefined();
          continue;
        }
        expect(time, `${table}.${name}`).toBeDefined();
        expect(columns[time!], `${table}.${name}`).toMatchObject({
          type: "timestamp",
          // Null: never chosen. A regular item is created with its place
          // (ticket #164): the time is always there.
          nullable: table !== "regularItems",
          conflict: "last-gesture-wins",
          gestureTime: time,
        });
      }
    }
    expect(gestureTimeColumns("householdSettings")).toEqual([
      "defaultStoreChosenAt",
      "planLengthChosenAt",
    ]);
    expect(gestureTimeColumns("shoppingItems")).toEqual([
      "checkedAt",
      "notUrgentAt",
      "removedAt",
    ]);
    expect(gestureTimeColumns("shoppingDishes")).toEqual([
      "checkedAt",
      "notUrgentAt",
      "removedAt",
    ]);
    expect(gestureTimeColumns("regularItems")).toEqual(["positionChosenAt"]);
    expect(gestureTimeColumns("shoppingPlaces")).toEqual(["positionChosenAt"]);
    expect(gestureTimeColumns("shoppingOrders")).toEqual(["resetChosenAt"]);
    expect(gestureTimeColumns("dishes")).toEqual([]);
  });
});

describe("one value in several columns (ticket #180)", () => {
  it("is the day and the slot of a free text and of a note, under the copy rule", () => {
    const declared = TABLE_NAMES.flatMap((table) =>
      Object.entries(tables[table].columns)
        .filter(([, column]) => column.together !== undefined)
        .map(([name]) => {
          expect(conflictPolicy(table, name)).toBe("duplicate");
          return `${table}.${name}`;
        }),
    );
    expect(declared).toEqual([
      "mealNotes.date",
      "mealNotes.slot",
      "mealRemarks.date",
      "mealRemarks.slot",
    ]);
    expect(togetherWith("mealNotes", "slot")).toEqual(["date", "slot"]);
    expect(togetherWith("mealNotes", "label")).toEqual(["label"]);
    expect(togetherWith("mealDishes", "date")).toEqual(["date"]);
  });
});

describe("start state (ticket #148)", () => {
  it("is declared only on the state of the list, on columns of the copy rule its row schema accepts", () => {
    const declared = TABLE_NAMES.filter(
      (table) => tables[table].startState !== undefined,
    );
    expect(declared).toEqual(["shoppingItems", "shoppingDishes"]);
    for (const table of declared) {
      const start = tables[table].startState!;
      for (const name of Object.keys(start)) {
        expect(tables[table].columns[name], `${table}.${name}`).toBeDefined();
        expect(conflictPolicy(table, name), `${table}.${name}`).toBe(
          "duplicate",
        );
      }
    }
  });

  it("is taken whole: « Sans magasin » chosen by hand or a store is a gesture", () => {
    const store = "6f9c1a2e-0000-4000-8000-000000000001";
    for (const table of ["shoppingItems", "shoppingDishes"] as const) {
      expect(
        isStartState(table, { storeId: null, storeOverridden: false }),
      ).toBe(true);
      // A creation of a dish line as sent: `storeOverridden` left out.
      expect(isStartState(table, { storeId: null, checked: true })).toBe(true);
      expect(
        isStartState(table, { storeId: null, storeOverridden: true }),
      ).toBe(false);
      expect(isStartState(table, { storeId: store })).toBe(false);
      expect(
        isStartState(table, { storeId: store, storeOverridden: true }),
      ).toBe(false);
    }
    expect(isStartState("dishes", { storeId: null })).toBe(false);
  });

  it("leaves the store out of a creation at the start state, and only then", () => {
    expect(
      withoutStartState("shoppingDishes", {
        mealDishId: "m",
        storeId: null,
        checked: true,
      }),
    ).toEqual({ mealDishId: "m", checked: true });
    const moved = { storeId: null, storeOverridden: true, checked: true };
    expect(withoutStartState("shoppingItems", moved)).toEqual(moved);
  });
});

describe("Dexie stores", () => {
  it("declares the primary key then the indexed columns", () => {
    expect(dexieStores()).toEqual({
      categories: "id",
      dishes: "id",
      stores: "id",
      dishCategories: "id, dishId, categoryId",
      dishIngredients: "id, dishId",
      mealDishes: "id, date, dishId",
      shoppingItems: "id, mealDishId",
      mealNotes: "id, date",
      mealRemarks: "id, date",
      shoppingDishes: "id, mealDishId",
      regularItems: "id",
      shoppingPlaces: "id",
      shoppingOrders: "id",
      householdSettings: "id",
    });
  });
});

describe("initial categories", () => {
  it("were the ones inserted by the server migration", () => {
    const sql = readFileSync(
      "src/db/migrations/0002_initial_categories.sql",
      "utf8",
    );
    const inserted = [...sql.matchAll(/\('([0-9a-f-]{36})', '([^']+)'\)/g)].map(
      ([, id, label]) => ({ id, label }),
    );
    expect(inserted).toEqual(
      EVERY_INITIAL_CATEGORY.map(({ id, label }) => ({ id, label })),
    );
    expect(inserted.map(({ label }) => label)).toEqual([
      "Rapide",
      "Normal",
      "Long",
      "Froid",
    ]);
  });

  it("get from the server migration the hue and pictogram they have here", () => {
    const sql = readFileSync(
      "src/db/migrations/0004_category_style_and_members.sql",
      "utf8",
    );
    const styled = [
      ...sql.matchAll(/\('([0-9a-f-]{36})'::uuid, '([a-z]+)', '([a-z]+)'\)/g),
    ].map(([, id, color, icon]) => ({ id, color, icon }));
    expect(styled).toEqual(
      EVERY_INITIAL_CATEGORY.map(({ id, color, icon }) => ({
        id,
        color,
        icon,
      })),
    );
  });

  it("are the ones the server migration that retires Normal and Long leaves", () => {
    const sql = readFileSync(
      "src/db/migrations/0007_retire_initial_categories.sql",
      "utf8",
    );
    const retired = [
      ...sql.matchAll(
        /\('([0-9a-f-]{36})'::uuid, '([^']+)', '([a-z]+)', '([a-z]+)'\)/g,
      ),
    ].map(([, id, label, color, icon]) => ({ id, label, color, icon }));
    expect(retired).toEqual(
      RETIRED_INITIAL_CATEGORIES.map(({ id, label, color, icon }) => ({
        id,
        label,
        color,
        icon,
      })),
    );
    expect(INITIAL_CATEGORIES.map(({ label }) => label)).toEqual([
      "Rapide",
      "Froid",
    ]);
    // It takes the lock of the pushes (SYNC_LOCK, src/server/sync/push.ts).
    expect(sql).toContain("select pg_advisory_xact_lock(4930918);");
  });

  it("are allowed by the checks of the server migration, and so is every other value", () => {
    // The latest definition of each check, whichever migration made it.
    const migrations = readdirSync("src/db/migrations")
      .filter((name) => name.endsWith(".sql"))
      .sort()
      .map((name) => readFileSync(`src/db/migrations/${name}`, "utf8"));
    const allowed = (constraint: string) => {
      const pattern = new RegExp(
        `${constraint}\\s+check \\(\\w+ in \\(([^)]*)\\)`,
      );
      const latest = migrations
        .map((sql) => pattern.exec(sql)?.[1])
        .filter((values) => values !== undefined)
        .at(-1)!;
      return [...latest.matchAll(/'([a-z]+)'/g)].map(([, value]) => value);
    };
    expect(allowed("categories_color_check")).toEqual([...CATEGORY_COLORS]);
    expect(allowed("categories_icon_check")).toEqual([...CATEGORY_ICONS]);
  });
});

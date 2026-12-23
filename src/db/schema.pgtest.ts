import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildDemoData } from "@/lib/model/demo-data";
import { dishCategoryId, mealDishId, newId } from "@/lib/model/ids";
import {
  INITIAL_CATEGORIES,
  RETIRED_INITIAL_CATEGORIES,
} from "@/lib/model/initial-data";
import {
  TABLES,
  TABLE_NAMES,
  allColumns,
  toSqlName,
  type ColumnType,
  type TableName,
} from "@/lib/model/tables";

import { listMigrations, migrate } from "./migrate";
import { seed } from "./seed";
import { openTestDatabase, type TestDatabase } from "./testing";

const POSTGRES_TYPES: Record<ColumnType, string> = {
  uuid: "uuid",
  text: "text",
  boolean: "boolean",
  date: "date",
  timestamp: "timestamp with time zone",
  double: "double precision",
  bigint: "bigint",
  integer: "integer",
};

const START = "2026-12-21";
const NOW = "2026-12-19T18:42:00.000Z";

let database: TestDatabase;
const query = <Row extends Record<string, unknown>>(
  sql: string,
  values?: unknown[],
) => database.client.query<Row>(sql, values);

/** Runs a statement that must be refused, without poisoning the connection. */
async function rejected(sql: string, values?: unknown[]): Promise<string> {
  await query("begin");
  try {
    await query(sql, values);
    await query("commit");
    return "accepted";
  } catch (error) {
    await query("rollback");
    return (
      (error as { constraint?: string }).constraint ?? (error as Error).message
    );
  }
}

beforeAll(async () => {
  database = await openTestDatabase();
});

afterAll(async () => {
  await database.close();
});

describe("migrations", () => {
  it("apply to an empty database, then have nothing left to do", async () => {
    const all = await listMigrations();
    expect(await migrate(database.client)).toEqual(all);
    expect(await migrate(database.client)).toEqual([]);
    const { rows } = await query(
      "select name from schema_migrations order by name",
    );
    expect(rows.map((row) => row.name)).toEqual(all);
  });

  it("create the initial categories with their deterministic identifiers", async () => {
    const { rows } = await query(
      `select id, label, color, icon from categories
       where deleted_at is null order by id`,
    );
    expect(rows).toEqual(
      INITIAL_CATEGORIES.map(({ id, label, color, icon }) => ({
        id,
        label,
        color,
        icon,
      })).sort((a, b) => a.id.localeCompare(b.id)),
    );
    // Normal and Long, of the first starting set, are there deleted.
    const { rows: retired } = await query(
      "select id from categories where deleted_at is not null order by id",
    );
    expect(retired.map((row) => row.id)).toEqual(
      RETIRED_INITIAL_CATEGORIES.map(({ id }) => id).sort(),
    );
  });
});

describe("Postgres schema and catalogue", () => {
  it("has exactly the catalogue tables, besides the server-only ones", async () => {
    // `schema_migrations`, the journal of writes and the members are never
    // synchronised as tables.
    const { rows } = await query(
      `select table_name from information_schema.tables
       where table_schema = current_schema()
         and table_name not in (
           'schema_migrations', 'sync_journal', 'members',
           'auth_challenges', 'auth_sessions', 'auth_requests'
         )`,
    );
    expect(rows.map((row) => row.table_name).sort()).toEqual(
      TABLE_NAMES.map((table) => TABLES[table].sqlName).sort(),
    );
  });

  it.each(TABLE_NAMES)(
    "%s: columns, types and nullability match",
    async (table) => {
      const { rows } = await query(
        `select column_name, data_type, is_nullable from information_schema.columns
       where table_schema = current_schema() and table_name = $1`,
        [TABLES[table].sqlName],
      );
      const actual = Object.fromEntries(
        rows.map((row) => [
          row.column_name,
          `${row.data_type} ${row.is_nullable === "YES" ? "null" : "not null"}`,
        ]),
      );
      const expected = Object.fromEntries(
        Object.entries(allColumns(table)).map(([name, column]) => [
          toSqlName(name),
          `${POSTGRES_TYPES[column.type]} ${column.nullable ? "null" : "not null"}`,
        ]),
      );
      expect(actual).toEqual(expected);
    },
  );

  it.each(TABLE_NAMES)("%s: foreign keys match", async (table) => {
    const { rows } = await query(
      `select kcu.column_name, ccu.table_name as target
       from information_schema.table_constraints tc
       join information_schema.key_column_usage kcu
         on kcu.constraint_name = tc.constraint_name and kcu.table_schema = tc.table_schema
       join information_schema.constraint_column_usage ccu
         on ccu.constraint_name = tc.constraint_name and ccu.table_schema = tc.table_schema
       where tc.constraint_type = 'FOREIGN KEY'
         and tc.table_schema = current_schema() and tc.table_name = $1`,
      [TABLES[table].sqlName],
    );
    const actual = Object.fromEntries(
      rows.map((row) => [row.column_name, row.target]),
    );
    const expected: Record<string, string> = {
      conflict_of: TABLES[table].sqlName,
    };
    for (const [name, column] of Object.entries(allColumns(table))) {
      if (column.references) {
        expected[toSqlName(name)] =
          TABLES[column.references as TableName].sqlName;
      }
    }
    expect(actual).toEqual(expected);
  });
});

describe("demo data", () => {
  it("is inserted once, whatever the number of runs", async () => {
    const data = buildDemoData(START);
    const first = await seed(database.client, data);
    // The initial categories already exist: the demo reuses them, and adds
    // the two of its household.
    expect(first).toEqual({
      categories: 2,
      dishes: 11,
      stores: 3,
      dishCategories: data.dishCategories.length,
      dishIngredients: data.dishIngredients.length,
      mealDishes: data.mealDishes.length,
      shoppingItems: 4,
      mealNotes: data.mealNotes.length,
      mealRemarks: data.mealRemarks.length,
      shoppingDishes: 0,
      regularItems: data.regularItems.length,
      shoppingPlaces: 0,
      shoppingOrders: 0,
      householdSettings: 0,
    });
    const second = await seed(database.client, data);
    expect(Object.values(second).every((count) => count === 0)).toBe(true);
  });

  it("reads back as the week of meals that was planned", async () => {
    const { rows } = await query(
      `select to_char(meal_dishes.date, 'YYYY-MM-DD') as date, slot, dishes.name
       from meal_dishes join dishes on dishes.id = meal_dishes.dish_id
       where meal_dishes.date between $1 and $2
       order by meal_dishes.date, slot desc, dishes.name`,
      [START, "2026-12-27"],
    );
    expect(rows).toHaveLength(10);
    expect(rows[0]).toEqual({
      date: "2026-12-21",
      slot: "lunch",
      name: "Salade niçoise",
    });
    expect(
      rows.filter((row) => row.date === "2026-12-23" && row.slot === "dinner"),
    ).toHaveLength(2);
    expect(rows.some((row) => row.date === "2026-12-25")).toBe(false);
  });
});

describe("server-set columns", () => {
  it("gives every write a new, higher version and refreshes updated_at", async () => {
    const id = newId();
    await query("insert into dishes (id, name) values ($1, 'Blanquette')", [
      id,
    ]);
    const inserted = (await query("select * from dishes where id = $1", [id]))
      .rows[0];
    expect(inserted.created_at).toBeInstanceOf(Date);
    expect(Number(inserted.server_version)).toBeGreaterThan(0);

    await query("update dishes set name = 'Blanquette de veau' where id = $1", [
      id,
    ]);
    const updated = (await query("select * from dishes where id = $1", [id]))
      .rows[0];
    expect(Number(updated.server_version)).toBeGreaterThan(
      Number(inserted.server_version),
    );
    expect(updated.created_at).toEqual(inserted.created_at);

    const { rows } = await query(
      "select max(server_version) as latest from dishes",
    );
    expect(rows[0].latest).toBe(updated.server_version);
  });

  it("ignores a version sent by a client", async () => {
    const id = newId();
    await query(
      "insert into dishes (id, name, server_version) values ($1, 'Pot-au-feu', 1)",
      [id],
    );
    const { rows } = await query(
      "select server_version from dishes where id = $1",
      [id],
    );
    expect(Number(rows[0].server_version)).toBeGreaterThan(1);
  });
});

describe("constraints", () => {
  const dish = newId();
  const author = newId();

  beforeAll(async () => {
    await query(
      "insert into dishes (id, name) values ($1, 'Tarte aux poireaux')",
      [dish],
    );
  });

  it("refuses empty labels", async () => {
    expect(
      await rejected("insert into dishes (id, name) values ($1, '   ')", [
        newId(),
      ]),
    ).toBe("dishes_name_check");
  });

  it("refuses a slot other than lunch or dinner", async () => {
    expect(
      await rejected(
        "insert into meal_dishes (id, date, slot, dish_id) values ($1, '2026-12-21', 'breakfast', $2)",
        [newId(), dish],
      ),
    ).toBe("meal_dishes_slot_check");
  });

  it("refuses a second original for the same dish in the same meal", async () => {
    const insert =
      "insert into meal_dishes (id, date, slot, dish_id) values ($1, '2027-02-01', 'dinner', $2)";
    await query(insert, [mealDishId("2027-02-01", "dinner", dish), dish]);
    expect(await rejected(insert, [newId(), dish])).toBe(
      "meal_dishes_natural_key",
    );
  });

  it("refuses a row referencing a dish that does not exist", async () => {
    const missing = newId();
    const category = INITIAL_CATEGORIES[0].id;
    expect(
      await rejected(
        "insert into dish_categories (id, dish_id, category_id) values ($1, $2, $3)",
        [dishCategoryId(missing, category), missing, category],
      ),
    ).toBe("dish_categories_dish_id_fkey");
  });

  it("accepts children inserted before their parent in the same transaction", async () => {
    const newDish = newId();
    await query("begin");
    await query(
      "insert into dish_ingredients (id, dish_id, label, position) values ($1, $2, 'Poireaux', 1)",
      [newId(), newDish],
    );
    await query("insert into dishes (id, name) values ($1, 'Flamiche')", [
      newDish,
    ]);
    await query("commit");
    const { rows } = await query(
      "select count(*) from dish_ingredients where dish_id = $1",
      [newDish],
    );
    expect(rows[0].count).toBe("1");
  });

  it("accepts a conflict copy and a row kept despite a deletion", async () => {
    const copy = newId();
    await query(
      `insert into dishes (id, name, conflict_of, conflict_kind, conflict_by, conflict_at)
       values ($1, 'Tarte poireaux-chèvre', $2, 'edit', $3, $4)`,
      [copy, dish, author, NOW],
    );
    await query(
      "update dishes set conflict_kind = 'delete', conflict_by = $2, conflict_at = $3 where id = $1",
      [dish, author, NOW],
    );
    const { rows } = await query(
      "select count(*) from dishes where conflict_kind is not null",
    );
    expect(rows[0].count).toBe("2");
  });

  it("refuses incomplete or contradictory conflict markers", async () => {
    const insert = `insert into dishes (id, name, conflict_of, conflict_kind, conflict_by, conflict_at)
                    values ($1, 'Copie', $2, $3, $4, $5)`;
    expect(await rejected(insert, [newId(), dish, null, null, null])).toBe(
      "dishes_conflict_marker",
    );
    expect(await rejected(insert, [newId(), null, "edit", author, NOW])).toBe(
      "dishes_conflict_marker",
    );
    expect(await rejected(insert, [newId(), dish, "delete", author, NOW])).toBe(
      "dishes_conflict_marker",
    );
    expect(await rejected(insert, [newId(), dish, "edit", null, NOW])).toBe(
      "dishes_conflict_marker",
    );
  });

  it("refuses shopping items that are neither manual nor planned", async () => {
    const insert = `insert into shopping_items (id, kind, label, store_overridden)
                    values ($1, $2, $3, $4)`;
    expect(await rejected(insert, [newId(), "manual", null, false])).toBe(
      "shopping_items_origin",
    );
    expect(await rejected(insert, [newId(), "manual", "Sel", true])).toBe(
      "shopping_items_origin",
    );
    expect(await rejected(insert, [newId(), "planned", null, false])).toBe(
      "shopping_items_origin",
    );
    expect(await rejected(insert, [newId(), "manual", "Sel", false])).toBe(
      "accepted",
    );
  });
});

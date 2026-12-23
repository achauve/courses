/**
 * Migration `0017` (ticket #158): the order of creation of meal dishes and
 * shopping items, a column only the server writes. It only adds: the rows of
 * before stay empty, and a server that does not name the column, like the
 * previous version after a rollback, still fills it by its default.
 */
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { mealDishId, newId } from "@/lib/model/ids";

import { listMigrations, migrate, MIGRATIONS_DIR } from "./migrate";
import { openTestDatabase, type TestDatabase } from "./testing";

const MIGRATION = "0017_created_version.sql";

let database: TestDatabase;
const query = <Row extends Record<string, unknown>>(
  sql: string,
  values?: unknown[],
) => database.client.query<Row>(sql, values);

/** A database of before: every migration up to `MIGRATION`, excluded. */
async function migrateBefore(): Promise<void> {
  const dir = await mkdtemp(path.join(tmpdir(), "migrations-"));
  try {
    for (const name of await listMigrations()) {
      if (name >= MIGRATION) continue;
      await copyFile(path.join(MIGRATIONS_DIR, name), path.join(dir, name));
    }
    await migrate(database.client, dir);
  } finally {
    await rm(dir, { recursive: true });
  }
}

/**
 * Inserts a dish planned for dinner and an article typed by hand, naming
 * only the columns the previous version knows, as its server does.
 */
async function insertAsBefore(label: string) {
  const dish = newId();
  const meal = mealDishId("2026-12-21", "dinner", dish);
  const item = newId();
  await query("insert into dishes (id, name) values ($1, $2)", [dish, label]);
  await query(
    `insert into meal_dishes (id, date, slot, dish_id)
     values ($1, '2026-12-21', 'dinner', $2)`,
    [meal, dish],
  );
  await query(
    `insert into shopping_items (id, kind, label, store_overridden)
     values ($1, 'manual', $2, false)`,
    [item, label],
  );
  return { meal, item };
}

async function createdVersions(ids: { meal: string; item: string }) {
  const meal = await query<{ created_version: string | null }>(
    "select created_version from meal_dishes where id = $1",
    [ids.meal],
  );
  const item = await query<{ created_version: string | null }>(
    "select created_version from shopping_items where id = $1",
    [ids.item],
  );
  const read = (value: string | null | undefined) =>
    value == null ? null : Number(value);
  return {
    meal: read(meal.rows[0]?.created_version),
    item: read(item.rows[0]?.created_version),
  };
}

beforeEach(async () => {
  database = await openTestDatabase();
});

afterEach(async () => {
  await database.close();
});

describe("migration 0017, the order of creation (ticket #158)", () => {
  it("fills no row of before, and every row inserted after, by its default", async () => {
    await migrateBefore();
    const before = await insertAsBefore("Avant");

    // The first one to run; the later ones follow it.
    expect((await migrate(database.client))[0]).toBe(MIGRATION);

    expect(await createdVersions(before)).toEqual({ meal: null, item: null });
    // The server of the previous version, after a rollback, does not name
    // the column: its insertions still get one.
    const after = await insertAsBefore("Après");
    const versions = await createdVersions(after);
    expect(versions.meal).toBeGreaterThan(0);
    expect(versions.item).toBeGreaterThan(versions.meal!);
  });

  it("orders the insertions of one transaction, which share one created_at", async () => {
    await migrate(database.client);
    await query("begin");
    const first = await insertAsBefore("Premier");
    const second = await insertAsBefore("Second");
    await query("commit");

    const a = await createdVersions(first);
    const b = await createdVersions(second);
    expect(b.item).toBeGreaterThan(a.item!);
    expect(b.meal).toBeGreaterThan(a.meal!);
    const { rows } = await query<{ count: string }>(
      "select count(distinct created_at) as count from shopping_items",
    );
    expect(Number(rows[0].count)).toBe(1);
  });

  it("never changes it: not by a modification, not by a restoration", async () => {
    await migrate(database.client);
    const ids = await insertAsBefore("Plat");
    const created = await createdVersions(ids);

    await query(
      "update shopping_items set label = 'Autre', deleted_at = now() where id = $1",
      [ids.item],
    );
    await query("update shopping_items set deleted_at = null where id = $1", [
      ids.item,
    ]);
    await query("update meal_dishes set deleted_at = now() where id = $1", [
      ids.meal,
    ]);
    await query("update meal_dishes set deleted_at = null where id = $1", [
      ids.meal,
    ]);

    expect(await createdVersions(ids)).toEqual(created);
    const { rows } = await query<{ server_version: string }>(
      "select server_version from shopping_items where id = $1",
      [ids.item],
    );
    expect(Number(rows[0].server_version)).toBeGreaterThan(created.item!);
  });
});

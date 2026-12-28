/**
 * The database that the tests of a file share (ticket #317): each one finds it
 * as the migrations left it, whatever the one before did.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { migrate } from "./migrate";
import {
  openTestDatabase,
  prepareReusableDatabase,
  type ReusableTestDatabase,
  type TestDatabase,
} from "./testing";

/** Every row of every table, as text, and where each sequence stands. */
async function readState({
  client,
  schema,
}: TestDatabase): Promise<Record<string, string[]>> {
  const state: Record<string, string[]> = {};
  const { rows: tables } = await client.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = $1 order by 1",
    [schema],
  );
  for (const { name } of tables) {
    // Without an order, on purpose: the place of the rows is compared too.
    const { rows } = await client.query<{ row: string }>(
      `select ctid::text || content::text as row from ${name} as content`,
    );
    state[name] = rows.map(({ row }) => row);
  }
  const { rows: sequences } = await client.query<{ name: string }>(
    "select sequencename as name from pg_sequences where schemaname = $1 order by 1",
    [schema],
  );
  for (const { name } of sequences) {
    const { rows } = await client.query<{ row: string }>(
      `select last_value || ' ' || is_called as row from ${name}`,
    );
    state[name] = rows.map(({ row }) => row);
  }
  return state;
}

/** What differs between two databases migrated at different times. */
const withoutTimes = (state: Record<string, string[]>) =>
  Object.fromEntries(
    Object.entries(state).map(([name, rows]) => [
      name,
      rows
        .map((row) =>
          row
            .replace(/^\(\d+,\d+\)/, "")
            .replaceAll(
              /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}[.\d]*\+\d{2}/g,
              "T",
            ),
        )
        .sort(),
    ]),
  );

describe("a database that the tests of a file share", () => {
  let prepared: ReusableTestDatabase;

  beforeAll(async () => {
    prepared = await prepareReusableDatabase();
  });

  afterAll(async () => {
    await prepared.drop();
  });

  it("is what the migrations leave in a new schema", async () => {
    const fresh = await openTestDatabase();
    try {
      await migrate(fresh.client);
      const expected = withoutTimes(await readState(fresh));
      expect(expected.categories).not.toHaveLength(0);
      expect(expected.sync_journal).not.toHaveLength(0);

      const database = await prepared.open();
      expect(withoutTimes(await readState(database))).toEqual(expected);
      await database.close();
    } finally {
      await fresh.close();
    }
  });

  it("keeps nothing of what was done with it before", async () => {
    const first = await prepared.open();
    const start = await readState(first);
    await first.client.query(`
      update categories set label = 'Autre', deleted_at = null;
      insert into dishes (id, name) values (gen_random_uuid(), 'Gratin');
      insert into meal_dishes (id, date, slot, dish_id)
        select gen_random_uuid(), '2026-12-21', 'dinner', id from dishes;
      insert into members (id, display_name)
        values (gen_random_uuid(), 'Alice');
      insert into sync_journal (
        mutation_id, user_id, device_id, table_name, row_id, type, fields,
        base_version, known_version, outcome, acted_at
      ) select gen_random_uuid(), id, id, 'dishes', id, 'create', '{}',
        0, 0, 'applied', now() from dishes;
      delete from schema_migrations;
    `);
    expect(await readState(first)).not.toEqual(start);
    await first.close();

    const second = await prepared.open();
    expect(await readState(second)).toEqual(start);
    await second.close();
  });

  it("does not wait for a connection left open in a transaction", async () => {
    const left = await prepared.open();
    const start = await readState(left);
    await left.client.query("begin");
    await left.client.query("update categories set label = 'Autre'");

    const next = await prepared.open();
    expect(await readState(next)).toEqual(start);
    // Closing late the one left open does nothing to the next.
    await left.close();
    expect(await readState(next)).toEqual(start);
    await next.close();
  });
});

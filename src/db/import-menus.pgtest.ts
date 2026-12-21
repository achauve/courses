/**
 * Import of past menus (ticket #70), on a real Postgres. Every name and
 * text here is made up for the tests.
 */
import "fake-indexeddb/auto";

import type { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { countConflicts } from "@/lib/local-db/conflicts";
import type { LocalDb } from "@/lib/local-db/db";
import { countPendingMutations } from "@/lib/local-db/mutations";
import { readSnapshot, selectMeals } from "@/lib/local-db/queries";
import { createLocalStore } from "@/lib/local-db/store";
import { createTestDb } from "@/lib/local-db/testing";
import { addDays } from "@/lib/model/dates";
import { mealDishId, newId } from "@/lib/model/ids";
import { createSyncEngine } from "@/lib/sync/engine";
import { SYNC_PATHS } from "@/lib/sync/protocol";
import type { Session } from "@/server/auth/session";
import { createSyncRoutes } from "@/server/sync/http";
import { SYNC_LOCK } from "@/server/sync/push";

import { connect } from "./connection";
import {
  importedDishId,
  importedNoteId,
  importMenus,
  InvalidMenusFileError,
  type ImportReport,
} from "./import-menus";
import { migrate } from "./migrate";
import { openTestDatabase, type TestDatabase } from "./testing";

const MEMBER: Session = {
  userId: "a11ce000-0000-4000-8000-000000000001",
  displayName: "Alice",
};

let database: TestDatabase;
let client: Client;

beforeEach(async () => {
  database = await openTestDatabase();
  client = database.client;
  await migrate(client);
});

afterEach(async () => {
  await database.close();
});

const FILE = {
  meals: [
    {
      date: "2024-03-04",
      slot: "dinner",
      entries: [
        { kind: "note", label: "Restes", raw: "ignored" },
        { kind: "dish", name: "Soupe orange", uncertain: true },
        { kind: "dish", name: "Tarte verte" },
        { kind: "note", label: "Fromage" },
      ],
      context: ["ignored"],
    },
    { date: "2024-03-05", slot: "lunch", entries: [] },
    {
      date: "2024-03-05",
      slot: "dinner",
      entries: [{ kind: "dish", name: "  soupe   ORANGE " }],
    },
  ],
  overlaps: [],
  unplaced: [],
};

async function count(table: string): Promise<number> {
  const { rows } = await client.query<{ count: number }>(
    `select count(*)::int as count from ${table}`,
  );
  return rows[0]!.count;
}

async function counts() {
  return {
    dishes: await count("dishes"),
    mealDishes: await count("meal_dishes"),
    mealNotes: await count("meal_notes"),
    journal: await count("sync_journal"),
  };
}

/** The entries of a meal, in the order of their creation time. */
async function mealEntries(date: string, slot: string) {
  const { rows } = await client.query<{ entry: string }>(
    `select entry from (
       select d.name as entry, md.created_at, md.server_version
       from meal_dishes md join dishes d on d.id = md.dish_id
       where md.date = $1 and md.slot = $2 and md.deleted_at is null
       union all
       select '« ' || label || ' »', created_at, server_version
       from meal_notes
       where date = $1 and slot = $2 and deleted_at is null
     ) entries order by created_at`,
    [date, slot],
  );
  return rows.map((row) => row.entry);
}

const NOTHING: Omit<ImportReport, "meals"> = {
  dishesCreated: 0,
  dishesReused: 0,
  mealDishesInserted: 0,
  mealNotesInserted: 0,
  entriesAlreadyThere: 0,
  skippedMeals: [],
};

describe("importMenus", () => {
  it("writes the meals of the file on an empty base, and nothing more the second time", async () => {
    const before = await counts();

    expect(await importMenus(client, FILE)).toEqual({
      ...NOTHING,
      meals: 2,
      dishesCreated: 2,
      mealDishesInserted: 3,
      mealNotesInserted: 2,
    });

    const soup = importedDishId("Soupe orange");
    const { rows: dishes } = await client.query(
      "select id, name from dishes order by name",
    );
    expect(dishes).toEqual([
      { id: soup, name: "Soupe orange" },
      { id: importedDishId("tarte verte"), name: "Tarte verte" },
    ]);
    expect(
      (await client.query("select id from meal_dishes order by id")).rows,
    ).toEqual(
      [
        mealDishId("2024-03-04", "dinner", soup),
        mealDishId("2024-03-04", "dinner", importedDishId("Tarte verte")),
        mealDishId("2024-03-05", "dinner", soup),
      ]
        .sort()
        .map((id) => ({ id })),
    );
    expect(
      (await client.query("select id from meal_notes order by label")).rows,
    ).toEqual([
      { id: importedNoteId("2024-03-04", "dinner", 3) },
      { id: importedNoteId("2024-03-04", "dinner", 0) },
    ]);
    // Dishes and free texts mixed, in the order of the file.
    expect(await mealEntries("2024-03-04", "dinner")).toEqual([
      "« Restes »",
      "Soupe orange",
      "Tarte verte",
      "« Fromage »",
    ]);
    // Nothing in the journal: these are not mutations of a device.
    expect((await counts()).journal).toBe(before.journal);

    const after = await counts();
    expect(await importMenus(client, FILE)).toEqual({
      ...NOTHING,
      meals: 2,
      dishesReused: 2,
      entriesAlreadyThere: 5,
    });
    expect(await counts()).toEqual(after);
  });

  it("reuses a live dish of the same name and leaves a meal filled in the app as it is", async () => {
    const own = newId();
    await client.query(
      "insert into dishes (id, name) values ($1, 'SOUPE  orange')",
      [own],
    );
    // A deleted dish of the same name is not reused.
    await client.query(
      "insert into dishes (id, name, deleted_at) values ($1, 'Tarte verte', now())",
      [newId()],
    );
    const planned = newId();
    await client.query(
      `insert into meal_notes (id, date, slot, label)
       values ($1, '2024-03-05', 'dinner', 'Au restaurant')`,
      [planned],
    );

    expect(await importMenus(client, FILE)).toEqual({
      ...NOTHING,
      meals: 2,
      dishesCreated: 1,
      dishesReused: 1,
      mealDishesInserted: 2,
      mealNotesInserted: 2,
      skippedMeals: [{ date: "2024-03-05", slot: "dinner" }],
    });
    expect(await mealEntries("2024-03-04", "dinner")).toEqual([
      "« Restes »",
      "SOUPE  orange",
      "Tarte verte",
      "« Fromage »",
    ]);
    expect(
      (
        await client.query(
          "select dish_id from meal_dishes where dish_id = $1",
          [own],
        )
      ).rowCount,
    ).toBe(1);
    // The meal filled in the app: untouched.
    expect(await mealEntries("2024-03-05", "dinner")).toEqual([
      "« Au restaurant »",
    ]);
  });

  it("never brings back nor overwrites an imported row changed in the app", async () => {
    await importMenus(client, FILE);
    const soup = importedDishId("Soupe orange");
    await client.query("update dishes set name = 'Velouté' where id = $1", [
      soup,
    ]);
    await client.query(
      "update meal_notes set deleted_at = now() where id = $1",
      [importedNoteId("2024-03-04", "dinner", 0)],
    );
    await client.query("update dishes set deleted_at = now() where id = $1", [
      importedDishId("Tarte verte"),
    ]);
    const after = await counts();

    expect(await importMenus(client, FILE)).toMatchObject({
      dishesCreated: 0,
      dishesReused: 2,
      mealDishesInserted: 0,
      mealNotesInserted: 0,
      skippedMeals: [],
    });
    expect(await counts()).toEqual(after);
    expect(await mealEntries("2024-03-04", "dinner")).toEqual([
      "Velouté",
      "Tarte verte",
      "« Fromage »",
    ]);
  });

  it("neither creates the dishes of a meal left aside, nor writes in a meal emptied in the app", async () => {
    // Planned in the app, then taken out: the household has used this meal.
    await client.query(
      `insert into meal_notes (id, date, slot, label, deleted_at)
       values ($1, '2024-03-05', 'dinner', 'Pizza', now())`,
      [newId()],
    );
    const file = {
      meals: [
        ...FILE.meals.slice(0, 2),
        {
          date: "2024-03-05",
          slot: "dinner",
          entries: [{ kind: "dish", name: "Gratin bleu" }],
        },
      ],
    };

    expect(await importMenus(client, file)).toMatchObject({
      dishesCreated: 2,
      skippedMeals: [{ date: "2024-03-05", slot: "dinner" }],
    });
    expect(
      (await client.query("select 1 from dishes where name = 'Gratin bleu'"))
        .rowCount,
    ).toBe(0);
  });

  it("does not fill again a meal emptied in the app after its dish was renamed", async () => {
    const own = newId();
    await client.query(
      "insert into dishes (id, name) values ($1, 'Tarte verte')",
      [own],
    );
    const file = {
      meals: [
        {
          date: "2024-03-06",
          slot: "lunch",
          entries: [{ kind: "dish", name: "Tarte verte" }],
        },
      ],
    };
    expect(await importMenus(client, file)).toMatchObject({ dishesReused: 1 });
    await client.query(
      "update meal_dishes set deleted_at = now() where id = $1",
      [mealDishId("2024-03-06", "lunch", own)],
    );
    await client.query(
      "update dishes set name = 'Tarte aux herbes' where id = $1",
      [own],
    );
    const after = await counts();

    expect(await importMenus(client, file)).toMatchObject({
      dishesCreated: 0,
      mealDishesInserted: 0,
      skippedMeals: [{ date: "2024-03-06", slot: "lunch" }],
    });
    expect(await counts()).toEqual(after);
  });

  it("gives new meals to the live dish of that name once the imported one is deleted", async () => {
    await importMenus(client, FILE);
    const imported = importedDishId("Tarte verte");
    await client.query("update dishes set deleted_at = now() where id = $1", [
      imported,
    ]);
    const own = newId();
    await client.query(
      "insert into dishes (id, name) values ($1, 'Tarte verte')",
      [own],
    );
    const longer = {
      meals: [
        ...FILE.meals,
        {
          date: "2024-03-08",
          slot: "lunch",
          entries: [{ kind: "dish", name: "Tarte verte" }],
        },
      ],
    };

    expect(await importMenus(client, longer)).toMatchObject({
      dishesCreated: 0,
      mealDishesInserted: 1,
      // The meal of the deleted dish: now another dish of that name.
      skippedMeals: [{ date: "2024-03-04", slot: "dinner" }],
    });
    expect(
      (
        await client.query(
          "select dish_id from meal_dishes where date = '2024-03-08'",
        )
      ).rows,
    ).toEqual([{ dish_id: own }]);
  });

  it("writes nothing in a dry run, and says the same", async () => {
    const before = await counts();
    const { rows: version } = await client.query(
      "select last_value from sync_version_seq",
    );

    const report = await importMenus(client, FILE, { dryRun: true });

    expect(report).toMatchObject({ dishesCreated: 2, mealNotesInserted: 2 });
    expect(await counts()).toEqual(before);
    expect(
      (await client.query("select last_value from sync_version_seq")).rows,
    ).toEqual(version);
    expect(await importMenus(client, FILE)).toEqual(report);
  });

  it.each([
    ["an unknown slot", { date: "2024-03-04", slot: "brunch", entries: [] }],
    [
      "a date that does not exist",
      { date: "2024-02-30", slot: "lunch", entries: [] },
    ],
    [
      "an empty label",
      {
        date: "2024-03-04",
        slot: "lunch",
        entries: [{ kind: "note", label: "  " }],
      },
    ],
    [
      "a name of more than 120 characters",
      {
        date: "2024-03-04",
        slot: "lunch",
        entries: [{ kind: "dish", name: "x".repeat(121) }],
      },
    ],
    [
      "an unknown kind of entry",
      {
        date: "2024-03-04",
        slot: "lunch",
        entries: [{ kind: "idea", label: "Tarte" }],
      },
    ],
    [
      "the same dish twice in a meal",
      {
        date: "2024-03-06",
        slot: "lunch",
        entries: [
          { kind: "dish", name: "Tarte verte" },
          { kind: "dish", name: "tarte verte" },
        ],
      },
    ],
    ["a meal twice", { date: "2024-03-04", slot: "dinner", entries: [] }],
    [
      "a control character",
      {
        date: "2024-03-07",
        slot: "lunch",
        entries: [{ kind: "note", label: "Tarte\u0000" }],
      },
    ],
    [
      "a meal that is not past",
      { date: "2026-12-21", slot: "lunch", entries: [] },
    ],
  ])("refuses a file with %s, writing nothing", async (_, meal) => {
    const before = await counts();

    await expect(
      importMenus(
        client,
        { meals: [...FILE.meals, meal] },
        { today: "2026-12-21" },
      ),
    ).rejects.toThrow(InvalidMenusFileError);

    expect(await counts()).toEqual(before);
  });

  it("waits for a push in progress: versions stay in commit order", async () => {
    const { rows: current } = await client.query<{ schema: string }>(
      "select current_schema() as schema",
    );
    const schema = current[0]!.schema;
    const other = await connect();
    try {
      await other.query(`set search_path to ${schema}`);
      await other.query("begin");
      await other.query("select pg_advisory_xact_lock($1)", [SYNC_LOCK]);
      let done = false;
      const importing = importMenus(client, FILE).then(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);

      // The push writes, then commits: the import's rows come after it, so
      // a device whose cursor passes the push has not passed them.
      const { rows } = await other.query<{ version: number }>(
        `insert into stores (id, label, position)
         values ($1, 'Marché', 1) returning server_version::float8 as version`,
        [newId()],
      );
      await other.query("commit");
      await importing;
      expect(done).toBe(true);
      const { rows: imported } = await client.query<{ version: number }>(
        `select min(server_version)::float8 as version from (
           select server_version from dishes where id = $1
           union all select server_version from meal_dishes
           union all select server_version from meal_notes) rows`,
        [importedDishId("Soupe orange")],
      );
      expect(imported[0]!.version).toBeGreaterThan(rows[0]!.version);
    } finally {
      await other.end();
    }
  });
});

describe("a device after the import", () => {
  /** Meals of many days: more rows than a page of pull. */
  function bigFile(days: number) {
    const meals = [];
    for (let day = 0; day < days; day += 1) {
      const date = addDays("2023-05-20", day);
      meals.push({
        date,
        slot: "dinner",
        entries: [
          { kind: "dish", name: `Plat ${day % 40}` },
          { kind: "note", label: `Note ${day}` },
          { kind: "dish", name: `Plat ${(day + 1) % 40}` },
        ],
      });
    }
    return { meals };
  }

  function device(): { db: LocalDb; sync: () => Promise<void> } {
    const db = createTestDb();
    const routes = createSyncRoutes(
      async () => ({ client, release: () => {} }),
      async () => MEMBER,
    );
    const engine = createSyncEngine({
      db,
      fetch: (input, init) => {
        const path = String(input);
        return routes[path === SYNC_PATHS.push ? "push" : "pull"](
          new Request(`http://localhost:3000${path}`, init),
        );
      },
    });
    return {
      db,
      sync: async () => {
        await engine.sync();
        expect(engine.getState().status).toBe("synced");
        expect(await countPendingMutations(db)).toBe(0);
      },
    };
  }

  it("receives the whole history, in the order of the file, and changes it without conflict", async () => {
    const file = bigFile(250);
    expect(await importMenus(client, file)).toMatchObject({
      dishesCreated: 40,
      mealDishesInserted: 500,
      mealNotesInserted: 250,
    });

    const phone = device();
    try {
      await phone.sync();
      expect(await phone.db.dishes.count()).toBeGreaterThanOrEqual(40);
      expect(await phone.db.mealDishes.count()).toBe(500);
      expect(await phone.db.mealNotes.count()).toBe(250);

      const snapshot = await readSnapshot(phone.db);
      const [day] = selectMeals(snapshot, "2023-05-21", 1);
      expect(
        day!.items.dinner.map((item) =>
          item.kind === "dish" ? item.dish.name : item.note.label,
        ),
      ).toEqual(["Plat 1", "Note 1", "Plat 2"]);

      // Changing an imported row is an ordinary write: no false conflict.
      const store = createLocalStore(phone.db);
      const dish = importedDishId("Plat 3");
      await store.dishes.save({
        id: dish,
        name: "Plat trois",
        categoryIds: [],
        ingredients: [],
      });
      await store.meals.removeNote(importedNoteId("2023-05-21", "dinner", 1));
      await store.dishes.remove(importedDishId("Plat 4"), {
        today: "2026-12-21",
      });
      await phone.sync();

      expect(await countConflicts(phone.db)).toBe(0);
      const { rows } = await client.query<{ outcome: string }>(
        "select distinct outcome from sync_journal",
      );
      expect(rows).toEqual([{ outcome: "applied" }]);
      expect(
        (await client.query("select name from dishes where id = $1", [dish]))
          .rows,
      ).toEqual([{ name: "Plat trois" }]);
    } finally {
      await phone.db.delete();
    }
  });
});

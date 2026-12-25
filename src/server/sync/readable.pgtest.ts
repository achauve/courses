/**
 * What a push writes can be read again by every device (ticket #219): a
 * device refuses a row that the shared schema refuses. Whatever is sent, on
 * every way to a row, it is brought to a readable value or refused alone.
 */
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import type { TestDatabase } from "@/db/testing";
import {
  dishCategoryId,
  householdSettingsId,
  mealDishId,
  newId,
  plannedShoppingItemId,
  shoppingDishId,
  shoppingOrderId,
  shoppingPlaceId,
} from "@/lib/model/ids";
import {
  TABLES,
  TABLE_NAMES,
  conflictPolicy,
  type ColumnDef,
  type TableName,
} from "@/lib/model/tables";
import {
  pullResponseSchema,
  pushResponseSchema,
  type PushedMutation,
  type PushResponse,
} from "@/lib/sync/protocol";
import { setLogSink, withApiLog } from "@/server/observability/api-log";

import { readChanges } from "./pull";
import {
  ALICE,
  BOB,
  SERVER_NOW,
  TestDevice,
  at,
  dishCategory,
  fields,
  mealDish,
  openSyncDatabase,
  plannedItem,
  readRow,
  rowsWhere,
  shoppingDish,
  statuses,
} from "./testing";

let database: TestDatabase;
let a: TestDevice;
let b: TestDevice;
/** Where the server was when the test began. */
let start: number;

beforeAll(async () => {
  database = await openSyncDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(async () => {
  start = (await readChanges(database.client, 0, 100_000)).cursor;
  a = new TestDevice(database, ALICE);
  b = new TestDevice(database, BOB);
});

const throughJson = (value: unknown): unknown =>
  JSON.parse(JSON.stringify(value));

/** The columns a device could not read in what the test wrote. */
async function unreadable(): Promise<string[]> {
  const page = await readChanges(database.client, start, 100_000);
  const { error } = pullResponseSchema.safeParse(throughJson(page));
  const paths = (error?.issues ?? []).map(({ path }) => path.join("."));
  return [...new Set(paths)];
}

afterEach(async () => {
  expect(await unreadable()).toEqual([]);
});

/** Pushes mutations, and reads the answer as the device does. */
async function push(
  device: TestDevice,
  ...mutations: PushedMutation[]
): Promise<PushResponse> {
  const response = await device.push(mutations);
  expect(pushResponseSchema.safeParse(throughJson(response)).error).toBe(
    undefined,
  );
  return response;
}

async function bothSync(): Promise<void> {
  await a.sync();
  await b.sync();
}

type Fields = Record<string, unknown>;

/** A row to write: its creation, and what a gesture sets with its time. */
interface Timed {
  id: string;
  row: Fields;
  /** Every time of the row at once. */
  gesture: (time: string) => Fields;
}

const mark = (name: string, time: string) => ({
  [name]: true,
  [`${name}At`]: time,
});

const marks = (time: string) => ({
  ...mark("checked", time),
  ...mark("notUrgent", time),
  ...mark("removed", time),
});

async function newStore(): Promise<string> {
  const id = newId();
  await a.apply(a.create("stores", id, fields.store("Marché")));
  return id;
}

/** A dish without ingredient, in a meal of its own. */
async function plannedDish() {
  const dishId = newId();
  const meal = mealDish("2026-12-21", "dinner", dishId);
  await a.apply(
    a.create("dishes", dishId, fields.dish("Soupe")),
    a.create("mealDishes", meal.id, meal.fields),
  );
  return { dishId, meal };
}

/** The tables whose rows hold a time given by a device. */
const TIMED_TABLES: [TableName, () => Promise<Timed>][] = [
  [
    "regularItems",
    async () => ({
      id: newId(),
      row: fields.regularItem("Un"),
      gesture: (time) => ({ position: 5, positionChosenAt: time }),
    }),
  ],
  [
    "shoppingItems",
    async () => ({ id: newId(), row: fields.manualItem("Un"), gesture: marks }),
  ],
  [
    "shoppingDishes",
    async () => {
      const { meal } = await plannedDish();
      const { id, fields: row } = shoppingDish(meal.id, false, null);
      return { id, row, gesture: marks };
    },
  ],
  [
    "shoppingPlaces",
    async () => {
      const storeId = await newStore();
      const untouched = { position: null, positionChosenAt: null };
      return {
        id: shoppingPlaceId(storeId, "sel"),
        row: { storeId, labelKey: "sel", ...untouched },
        gesture: (time) => ({ position: 5, positionChosenAt: time }),
      };
    },
  ],
  [
    "shoppingOrders",
    async () => {
      const storeId = await newStore();
      return {
        id: shoppingOrderId(storeId),
        row: { storeId, resetAt: null, resetChosenAt: null },
        gesture: (time) => ({ resetAt: time, resetChosenAt: time }),
      };
    },
  ],
  [
    "householdSettings",
    async () => {
      // One row for all: each test begins without it.
      await database.client.query("delete from household_settings");
      return {
        id: householdSettingsId(),
        row: {
          defaultStoreId: null,
          defaultStoreChosenAt: null,
          planLength: null,
          planLengthChosenAt: null,
        },
        gesture: (time) => ({
          defaultStoreChosenAt: time,
          planLength: 7,
          planLengthChosenAt: time,
        }),
      };
    },
  ],
];

/** Those of which two devices may make two versions, and how. */
const CONTESTED: [TableName, () => Promise<[Fields, Fields]>][] = [
  ["regularItems", async () => [{ label: "Deux" }, { label: "Trois" }]],
  ["shoppingItems", async () => [{ label: "Deux" }, { label: "Trois" }]],
  [
    "shoppingDishes",
    async () => [
      { storeId: await newStore(), storeOverridden: true },
      { storeId: await newStore(), storeOverridden: true },
    ],
  ],
];

const timeColumns = (table: TableName) =>
  Object.entries(TABLES[table].columns as Record<string, ColumnDef>)
    .filter(([, { type }]) => type === "timestamp")
    .map(([name]) => name);

/** Later than the clock of the server, up to the last time that can be sent. */
const LATE = [
  "2026-12-21T09:00:00.000Z",
  "9999-12-31T23:59:59.999Z",
  "9999-12-31T23:59:59-14:00",
];

/** Before the first year, once in UTC. */
const BEFORE = "0001-01-01T00:00:00+14:00";

const NOW = SERVER_NOW.toISOString();

it("covers every time a device gives, and every table with two versions", () => {
  const timed = TABLE_NAMES.filter((table) => timeColumns(table).length > 0);
  expect(TIMED_TABLES.map(([table]) => table).sort()).toEqual(timed.sort());
  const contested = timed.filter((table) =>
    Object.keys(TABLES[table].columns).some(
      (name) =>
        conflictPolicy(table, name) === "duplicate" &&
        // What the identifier derives from never changes.
        !["shoppingPlaces", "shoppingOrders"].includes(table),
    ),
  );
  expect(CONTESTED.map(([table]) => table).sort()).toEqual(contested);
});

describe.each(TIMED_TABLES)("the times of %s", (table, make) => {
  const times = timeColumns(table);
  const all = (time: string) =>
    Object.fromEntries(times.map((name) => [name, time]));

  it("are all in the gesture of these tests", async () => {
    expect((await make()).gesture(NOW)).toMatchObject(all(NOW));
  });

  describe.each(LATE)(
    "%s is brought back to the clock of the server",
    (late) => {
      it("in a creation", async () => {
        const { id, row, gesture } = await make();
        await push(a, a.create(table, id, { ...row, ...gesture(late) }));
        expect(await readRow(database, table, id)).toMatchObject(all(NOW));
      });

      it("in a modification", async () => {
        const { id, row, gesture } = await make();
        await push(
          a,
          a.create(table, id, row),
          a.update(table, id, gesture(late)),
        );
        expect(await readRow(database, table, id)).toMatchObject(all(NOW));
      });
    },
  );

  it("before the first year, are refused alone", async () => {
    const { id, row, gesture } = await make();
    const response = await push(
      a,
      a.create(table, id, { ...row, ...gesture(BEFORE) }),
      a.create(table, id, row),
    );
    expect(statuses(response)).toEqual(["rejected", "applied"]);
  });
});

describe.each(CONTESTED)(
  "the times of two versions of %s",
  (table, versions) => {
    /** Modified by the other device without this one knowing. */
    async function modifiedElsewhere() {
      const [, make] = TIMED_TABLES.find(([name]) => name === table)!;
      const { id, row, gesture } = await make();
      const [theirs, mine] = await versions();
      await a.apply(a.create(table, id, row));
      await bothSync();
      await a.apply(a.update(table, id, theirs));
      return { id, mine, gesture };
    }

    /** The times that are set in the version set aside: each value once. */
    async function timesOf(id: string) {
      const copies = await rowsWhere(database, table, "conflictOf", id);
      expect(copies).toHaveLength(1);
      const times = timeColumns(table).map((name) => copies[0]![name]);
      return [...new Set(times.filter((time) => time !== null))];
    }

    describe.each(LATE)(
      "%s is brought back to the clock of the server",
      (late) => {
        it("in the version set aside", async () => {
          const { id, mine, gesture } = await modifiedElsewhere();
          const change = b.update(table, id, { ...mine, ...gesture(late) });
          expect(statuses(await push(b, change))).toEqual(["conflict"]);
          expect(await timesOf(id)).toEqual([NOW]);
          // Its answer lost, the device sends it again.
          expect(statuses(await push(b, change))).toEqual(["conflict"]);
        });

        it("in what continues it", async () => {
          const { id, mine, gesture } = await modifiedElsewhere();
          const sent = [
            b.update(table, id, mine),
            b.update(table, id, gesture(late)),
          ];
          expect(statuses(await push(b, ...sent))).toEqual([
            "conflict",
            "conflict",
          ]);
          expect(await timesOf(id)).toEqual([NOW]);
          expect(statuses(await push(b, ...sent))).toEqual([
            "conflict",
            "conflict",
          ]);
        });

        it("in what continues it in a later push, its answer lost", async () => {
          const { id, mine, gesture } = await modifiedElsewhere();
          const change = b.update(table, id, mine);
          await push(b, change);
          await push(b, change, b.update(table, id, gesture(late)));
          expect(await timesOf(id)).toEqual([NOW]);
        });

        it("in what continues it once received", async () => {
          const { id, mine, gesture } = await modifiedElsewhere();
          await push(b, b.update(table, id, mine));
          await b.sync();
          const [copy] = await rowsWhere(database, table, "conflictOf", id);
          await push(b, b.update(table, copy!.id, gesture(late)));
          expect(await timesOf(id)).toEqual([NOW]);
        });
      },
    );
  },
);

describe.each(["before", "after"])(
  "the times of an article, a move arriving %s them",
  (order) => {
    it.each(LATE)(
      "%s is brought back to the clock of the server",
      async (late) => {
        const { dishId, meal } = await plannedDish();
        const state = shoppingDish(meal.id, false, null);
        await a.apply(a.create("shoppingDishes", state.id, state.fields));
        await bothSync();
        const next = mealDish("2026-12-22", "lunch", dishId);
        const move = [
          a.create("mealDishes", next.id, next.fields),
          { ...a.remove("mealDishes", meal.id), movedTo: next.id },
        ];
        const gesture = b.update("shoppingDishes", state.id, marks(late));
        if (order === "before") await push(a, ...move);
        await push(b, gesture);
        if (order === "after") await push(a, ...move);
        expect(
          await readRow(database, "shoppingDishes", shoppingDishId(next.id)),
        ).toMatchObject(marks(NOW));
      },
    );
  },
);

describe("the time of a deletion", () => {
  /** Deleted by A, on a clock ahead of the server, while B did not know. */
  async function deletedAhead(): Promise<string> {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Soupe")));
    await bothSync();
    const ahead = "2026-12-21T09:00:00.000Z";
    await a.apply(a.remove("dishes", dishId, { at: ahead }));
    return dishId;
  }

  const mention = {
    deletedAt: null,
    conflictKind: "delete",
    conflictBy: ALICE.userId,
    conflictAt: NOW,
  };

  it("is never later than the server in the mention of a dish modified", async () => {
    const dishId = await deletedAhead();
    await push(b, b.update("dishes", dishId, { name: "Soupe de pois" }));
    expect(await readRow(database, "dishes", dishId)).toMatchObject(mention);
  });

  it("nor in that of a dish whose ingredients were modified", async () => {
    const dishId = await deletedAhead();
    const ingredient = fields.ingredient(dishId, "Pois");
    await push(b, b.create("dishIngredients", newId(), ingredient));
    expect(await readRow(database, "dishes", dishId)).toMatchObject(mention);
  });

  it.each([LATE.at(-1)!, BEFORE])("%s is refused alone", async (time) => {
    const dishId = newId();
    const response = await push(
      a,
      a.create("dishes", dishId, fields.dish("Soupe")),
      a.remove("dishes", dishId, { at: time }),
      a.update("dishes", dishId, { name: "Soupe de pois" }),
    );
    expect(statuses(response)).toEqual(["applied", "rejected", "applied"]);
  });
});

describe("an identifier derived from another one", () => {
  const upper = (id: string) => id.toUpperCase();

  it("is refused when it does not match the row as it is stored", async () => {
    const [dishId, categoryId, storeId, ingredientId] = [
      newId(),
      newId(),
      newId(),
      newId(),
    ];
    const meal = mealDish("2026-12-21", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish("Soupe")),
      a.create("categories", categoryId, fields.category("Hiver")),
      a.create("stores", storeId, fields.store("Marché")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Sel"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    const time = at("09:00");
    const place = { labelKey: "sel", position: 1, positionChosenAt: time };
    const wrong: [TableName, string, Record<string, unknown>][] = [
      [
        "mealDishes",
        mealDishId("2026-12-22", "lunch", upper(dishId)),
        mealDish("2026-12-22", "lunch", upper(dishId)).fields,
      ],
      [
        "dishCategories",
        dishCategoryId(upper(dishId), categoryId),
        dishCategory(upper(dishId), categoryId).fields,
      ],
      [
        "shoppingItems",
        plannedShoppingItemId(upper(meal.id), ingredientId),
        plannedItem(upper(meal.id), ingredientId, true, time).fields,
      ],
      [
        "shoppingDishes",
        shoppingDishId(upper(meal.id)),
        shoppingDish(upper(meal.id), true, time).fields,
      ],
      [
        "shoppingPlaces",
        shoppingPlaceId(upper(storeId), "sel"),
        { storeId: upper(storeId), ...place },
      ],
      [
        "shoppingOrders",
        shoppingOrderId(upper(storeId)),
        { storeId: upper(storeId), resetAt: time, resetChosenAt: time },
      ],
    ];
    const response = await push(
      a,
      ...wrong.map(([table, id, row]) => a.create(table, id, row)),
      a.update("dishes", dishId, { name: "Soupe de pois" }),
    );
    expect(response.results.map(({ reason }) => reason)).toEqual([
      ...wrong.map(() => "unreadable_row:id"),
      undefined,
    ]);
    for (const [table, id] of wrong) {
      expect(await readRow(database, table, id)).toBe(undefined);
    }
  });
});

it("a text that is not well formed is refused alone", async () => {
  const dishId = newId();
  const half = "sel\ud800";
  const place = { labelKey: half, position: 1, positionChosenAt: at("09:00") };
  const response = await push(
    a,
    a.create("shoppingPlaces", newId(), { storeId: null, ...place }),
    a.create("dishes", newId(), fields.dish(half)),
    a.create("dishes", dishId, fields.dish("Soupe")),
  );
  expect(statuses(response)).toEqual(["rejected", "rejected", "applied"]);
});

describe("a row that something else made unreadable", () => {
  let id: string;

  beforeEach(async () => {
    id = newId();
    await a.apply(a.create("shoppingItems", id, fields.manualItem("Sel")));
    await database.client.query(
      `update shopping_items set checked_at = '10000-01-01T00:00:00Z'
       where id = $1`,
      [id],
    );
    expect(await unreadable()).toEqual(["rows.shoppingItems.0.checkedAt"]);
    await a.sync();
  });

  it("can still be deleted", async () => {
    const { results } = await a.push([a.remove("shoppingItems", id)]);
    expect(results).toMatchObject([{ status: "applied" }]);
    // Put right, for the check that ends each test.
    await database.client.query(
      "update shopping_items set checked_at = null where id = $1",
      [id],
    );
  });

  it("does not hold back a push that would copy it: the rest of the push is done", async () => {
    const { dishId, meal: monday } = await plannedDish();
    const tuesday = mealDish("2026-12-22", "dinner", dishId);
    const [rice, salt, extra] = [newId(), newId(), newId()];
    const lines = [rice, salt].map((ingredient) => ({
      before: plannedItem(monday.id, ingredient, true, at("09:00")),
      after: plannedItem(tuesday.id, ingredient, true, at("09:00")),
    }));
    const move = (from: string, to: string): PushedMutation => ({
      ...a.remove("mealDishes", from),
      movedTo: to,
    });
    await a.apply(
      ...[rice, salt].map((ingredient, index) =>
        a.create(
          "dishIngredients",
          ingredient,
          fields.ingredient(dishId, `Un ${index}`),
        ),
      ),
      ...lines.map(({ before }) =>
        a.create("shoppingItems", before.id, before.fields),
      ),
    );
    await a.apply(
      a.create("mealDishes", tuesday.id, tuesday.fields),
      ...lines.map(({ after }) =>
        a.create("shoppingItems", after.id, after.fields),
      ),
      move(monday.id, tuesday.id),
    );
    await a.apply(
      ...lines.map(({ after }) =>
        a.update("shoppingItems", after.id, mark("checked", at("10:00"))),
      ),
    );
    const setTime = (time: string) =>
      database.client.query(
        "update shopping_items set checked_at = $2 where id = $1",
        [lines[0]!.after.id, time],
      );
    await setTime("10000-01-01T00:00:00Z");
    const back = [
      a.update("mealDishes", monday.id, { deletedAt: null }),
      move(tuesday.id, monday.id),
      a.create("shoppingItems", extra, fields.manualItem("Thym")),
    ];

    // The dish comes back in one push, and leaves the other meal in the next.
    expect(statuses(await a.push(back.slice(0, 1)))).toEqual(["applied"]);
    const logged: string[] = [];
    let last: PushResponse;
    setLogSink((_level, line) => logged.push(line));
    try {
      await withApiLog("sync/push", async () => {
        last = await a.push(back.slice(1));
        return Response.json({});
      })(new Request("http://localhost:3000/api/sync/push"));
    } finally {
      setLogSink();
    }
    expect(statuses(last!)).toEqual(["applied", "applied"]);

    // Not in silence: the table and the column, and nothing of the row.
    expect(logged.map((line) => JSON.parse(line))).toEqual([
      {
        level: "warn",
        event: "api",
        route: "sync/push",
        status: 200,
        ms: expect.any(Number),
        leftOut: "shoppingItems.checkedAt",
      },
    ]);

    const read = (row: string) => readRow(database, "shoppingItems", row);
    expect(await read(extra)).toMatchObject({ label: "Thym" });
    expect(await readRow(database, "mealDishes", tuesday.id)).toMatchObject({
      deletedAt: expect.any(String),
    });
    // What can be read is copied; the other article is to buy, not lost.
    expect(await read(lines[1]!.before.id)).toMatchObject({
      checked: true,
      checkedAt: at("10:00"),
    });
    expect(await read(lines[0]!.before.id)).toMatchObject({
      checked: false,
      checkedAt: null,
    });
    // The rows that no device can read are the same two as before.
    expect(await unreadable()).toHaveLength(2);
    await setTime(at("10:00"));
    await database.client.query(
      "update shopping_items set checked_at = null where id = $1",
      [id],
    );
  });
});

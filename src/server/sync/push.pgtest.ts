/** Mechanics of a push: order, idempotence, rejections, one transaction. */
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { STATEMENT_TIMEOUT_MS } from "@/db/bounded";
import { connect } from "@/db/connection";
import type { TestDatabase } from "@/db/testing";
import { conflictCopyId, newId } from "@/lib/model/ids";
import type { ClientBase } from "pg";

import { processPush } from "./push";
import {
  ALICE,
  BOB,
  SERVER_NOW,
  TestDevice,
  at,
  fields,
  mealDish,
  openSyncDatabase,
  plannedItem,
  readRow,
  statuses,
} from "./testing";

let database: TestDatabase;
let a: TestDevice;
let b: TestDevice;

beforeAll(async () => {
  database = await openSyncDatabase();
});

afterAll(async () => {
  await database.close();
});

beforeEach(() => {
  a = new TestDevice(database, ALICE);
  b = new TestDevice(database, BOB);
});

async function journalOf(mutationId: string) {
  const { rows } = await database.client.query(
    `select user_id, device_id, table_name, row_id, parent_id, type, fields,
            base_version::float8 as base_version, outcome, reason,
            written_row_id, server_version::float8 as server_version
     from sync_journal where mutation_id = $1`,
    [mutationId],
  );
  return rows;
}

describe("applying mutations", () => {
  it("applies them in order and gives the rows back with their version", async () => {
    const dishId = newId();
    const ingredientId = newId();
    const response = await a.push([
      a.create("dishes", dishId, fields.dish("  Pot-au-feu ")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Poireaux"),
      ),
      a.update("dishes", dishId, { name: "Pot-au-feu maison" }),
      a.remove("dishIngredients", ingredientId, { at: at("11:00") }),
    ]);

    expect(statuses(response)).toEqual([
      "applied",
      "applied",
      "applied",
      "applied",
    ]);
    expect(response.missing).toEqual([]);
    const dish = response.rows.dishes?.[0];
    expect(dish).toMatchObject({
      id: dishId,
      name: "Pot-au-feu maison",
      deletedAt: null,
    });
    // Set by the server only.
    expect(dish?.serverVersion).toBeGreaterThan(0);
    expect(dish?.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(response.rows.dishIngredients?.[0]).toMatchObject({
      id: ingredientId,
      deletedAt: at("11:00"),
    });
  });

  it("gives every write a version above the previous ones", async () => {
    const first = newId();
    const second = newId();
    await a.apply(a.create("dishes", first, fields.dish("Un")));
    await b.apply(b.create("dishes", second, fields.dish("Deux")));
    await a.apply(a.update("dishes", first, { name: "Un bis" }));

    const one = await readRow(database, "dishes", first);
    const two = await readRow(database, "dishes", second);
    expect(one!.serverVersion).toBeGreaterThan(two!.serverVersion);
  });

  it("records every mutation in the journal", async () => {
    const dishId = newId();
    const ingredientId = newId();
    const creation = a.create("dishes", dishId, fields.dish("Daube"));
    const addition = a.create(
      "dishIngredients",
      ingredientId,
      fields.ingredient(dishId, "Bœuf"),
      { at: at("12:34") },
    );
    await a.apply(creation, addition);

    const row = await readRow(database, "dishIngredients", ingredientId);
    expect(await journalOf(addition.id)).toEqual([
      {
        user_id: ALICE.userId,
        device_id: a.id,
        table_name: "dishIngredients",
        row_id: ingredientId,
        parent_id: dishId,
        type: "create",
        fields: fields.ingredient(dishId, "Bœuf"),
        base_version: 0,
        outcome: "applied",
        reason: null,
        written_row_id: ingredientId,
        server_version: row!.serverVersion,
      },
    ]);
    const { rows } = await database.client.query(
      "select acted_at, received_at from sync_journal where mutation_id = $1",
      [addition.id],
    );
    expect(rows[0].acted_at.toISOString()).toBe(at("12:34"));
    expect(rows[0].received_at).toBeInstanceOf(Date);
  });
});

describe("what the journal keeps of a modification", () => {
  it("only the fields really written, not the ones sent with the value the server has", async () => {
    const dishId = newId();
    const ingredientId = newId();
    await a.apply(
      a.create("dishes", dishId, fields.dish("Blanquette")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Veau"),
      ),
    );
    await a.sync();

    const change = a.update("dishIngredients", ingredientId, {
      label: "Veau",
      position: 3,
    });
    await a.apply(change);

    const [entry] = await journalOf(change.id);
    expect(entry.outcome).toBe("applied");
    expect(entry.fields).toEqual({ position: 3 });
  });
});

describe("idempotence", () => {
  it("ignores a mutation it has already processed", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Cassoulet")));
    await a.sync();
    const rename = a.update("dishes", dishId, { name: "Cassoulet toulousain" });
    const first = await a.push([rename]);
    const version = (await readRow(database, "dishes", dishId))!.serverVersion;

    // Meanwhile the other device, which has seen it, renames the dish again.
    await b.sync();
    await b.apply(
      b.update("dishes", dishId, { name: "Cassoulet de Castelnaudary" }),
    );
    const again = await a.push([rename]);

    expect(again.results).toEqual(first.results);
    expect(await journalOf(rename.id)).toHaveLength(1);
    // Not applied a second time: the later value is still there.
    const dish = await readRow(database, "dishes", dishId);
    expect(dish!.name).toBe("Cassoulet de Castelnaudary");
    expect(dish!.serverVersion).toBeGreaterThan(version);
    // The device still receives the current state of the row.
    expect(again.rows.dishes?.[0]).toMatchObject({
      id: dishId,
      name: "Cassoulet de Castelnaudary",
    });
  });

  // A device that gave up on a push sends it again while the server may still
  // be at it (ticket #322).
  it("sent again while it is being processed, waits for it and applies nothing twice", async () => {
    const dishId = newId();
    const mutations = [
      a.create("dishes", dishId, fields.dish("Gratin")),
      a.update("dishes", dishId, { name: "Gratin dauphinois" }),
    ];
    const push = (client: Pick<ClientBase, "query">) =>
      processPush(client, {
        session: ALICE,
        deviceId: a.id,
        mutations,
        now: SERVER_NOW,
      });
    const other = await connect();
    try {
      await other.query(`set search_path to ${database.schema}`);
      let again: Promise<unknown> | undefined;
      // The second push begins once the first one has written, not yet
      // committed.
      const first = await push({
        query: (async (...args: Parameters<ClientBase["query"]>) => {
          if (args[0] === "commit") {
            again = push(other);
            await vi.waitFor(async () => {
              const { rows } = await database.client.query(
                "select 1 from pg_locks where locktype = 'advisory' and not granted",
              );
              expect(rows).toHaveLength(1);
            });
          }
          return database.client.query(...args);
        }) as unknown as ClientBase["query"],
      });

      expect(statuses(first)).toEqual(["applied", "applied"]);
      expect(await again).toEqual(first);
      for (const { id } of mutations) {
        expect(await journalOf(id)).toHaveLength(1);
      }
    } finally {
      await other.end();
    }
  });

  it("gives the same conflict answer when a set-aside mutation comes back", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Brandade")));
    await a.sync();
    await b.sync();
    await a.apply(a.update("dishes", dishId, { name: "Brandade de morue" }));
    const rename = b.update("dishes", dishId, { name: "Brandade nîmoise" });

    const first = await b.push([rename]);
    const again = await b.push([rename]);

    expect(first.results[0]?.status).toBe("conflict");
    expect(again.results).toEqual(first.results);
    const { rows } = await database.client.query(
      "select count(*)::int as copies from dishes where conflict_of = $1",
      [dishId],
    );
    expect(rows[0].copies).toBe(1);
    expect(again.rows.dishes).toHaveLength(2);
  });
});

describe("rejected mutations", () => {
  it("rejects an invalid mutation without blocking the following ones", async () => {
    const dishId = newId();
    const invalid = a.create("dishes", newId(), fields.dish("   "));
    const valid = a.create("dishes", dishId, fields.dish("Aligot"));
    const response = await a.push([invalid, valid]);

    expect(response.results).toEqual([
      { id: invalid.id, status: "rejected", reason: "invalid_row:name" },
      { id: valid.id, status: "applied" },
    ]);
    // The row that was refused does not exist: the device must drop it.
    expect(response.missing).toEqual([{ table: "dishes", id: invalid.rowId }]);
    expect(await readRow(database, "dishes", dishId)).toBeDefined();
    expect(await journalOf(invalid.id)).toMatchObject([
      { outcome: "rejected", written_row_id: null, server_version: null },
    ]);
  });

  it.each([
    ["half of an emoji", "Soupe \ud83c"],
    ["a null character", "Soupe\u0000"],
  ])(
    "rejects alone a mutation the journal cannot hold (%s), every time it comes back",
    async (_case, name) => {
      const dishId = newId();
      const unrecordable = a.create("dishes", newId(), fields.dish(name));
      const valid = a.create("dishes", dishId, fields.dish("Garbure"));

      // Not a failure of the push: the device would send the same queue
      // again, for ever.
      const first = await a.push([unrecordable, valid]);
      const again = await a.push([unrecordable, valid]);

      expect(statuses(first)).toEqual(["rejected", "applied"]);
      expect(again.results).toEqual(first.results);
      expect(first.missing).toEqual([
        { table: "dishes", id: unrecordable.rowId },
      ]);
      expect(
        await readRow(database, "dishes", unrecordable.rowId),
      ).toBeUndefined();
      expect(await readRow(database, "dishes", dishId)).toMatchObject({
        name: "Garbure",
      });
    },
  );

  it("writes the vegetable pictogram, and refuses alone one it does not know", async () => {
    const carrot = a.create("categories", newId(), {
      ...fields.category("Légumes"),
      icon: "carrot",
    });
    const unknown = a.create("categories", newId(), {
      ...fields.category("Aubergines"),
      icon: "eggplant",
    });
    const response = await a.push([carrot, unknown]);

    // Refused by the server, not by the check of Postgres: the push goes on.
    expect(response.results).toEqual([
      { id: carrot.id, status: "applied" },
      { id: unknown.id, status: "rejected", reason: "invalid_row:icon" },
    ]);
    expect(await readRow(database, "categories", carrot.rowId)).toMatchObject({
      icon: "carrot",
    });
    expect(
      await readRow(database, "categories", unknown.rowId),
    ).toBeUndefined();
  });

  it("keeps of a refusal its reason only, nothing of what was written", async () => {
    const refused = a.create("dishes", newId(), fields.dish("   "));
    const kept = a.create("dishes", newId(), fields.dish("Aligot"));

    await a.push([refused, kept]);

    expect(await journalOf(refused.id)).toMatchObject([
      { outcome: "rejected", reason: "invalid_row:name", fields: {} },
    ]);
    // The conflict rule reads the fields of the others.
    expect(await journalOf(kept.id)).toMatchObject([
      { outcome: "applied", fields: { name: "Aligot" } },
    ]);
  });

  it("answers a rejected mutation the same way when it comes back", async () => {
    const invalid = a.create("dishes", newId(), fields.dish(""));
    const first = await a.push([invalid]);
    const again = await a.push([invalid]);

    expect(again.results).toEqual(first.results);
    expect(again.missing).toEqual(first.missing);
  });

  it.each([
    [
      "a modification of a row the server does not have",
      (device: TestDevice) => device.update("dishes", newId(), { name: "X" }),
      "unknown_row",
    ],
    [
      "a deletion of a row the server does not have",
      (device: TestDevice) => device.remove("dishes", newId()),
      "unknown_row",
    ],
    [
      "a creation with a field that does not exist",
      (device: TestDevice) =>
        device.create("dishes", newId(), { name: "X", price: 3 }),
      "invalid_fields",
    ],
    [
      "a creation with a missing field",
      (device: TestDevice) => device.create("stores", newId(), { label: "X" }),
      "invalid_fields",
    ],
    [
      "a creation that sets a column of the server",
      (device: TestDevice) =>
        device.create("dishes", newId(), { name: "X", serverVersion: 999 }),
      "invalid_fields",
    ],
    [
      "a link whose identifier is not derived from its key",
      (device: TestDevice) =>
        device.create(
          "mealDishes",
          newId(),
          mealDish("2026-12-21", "lunch", newId()).fields,
        ),
      "invalid_row:id",
    ],
  ])("rejects %s", async (_name, build, reason) => {
    const mutation = build(a);
    const response = await a.push([mutation]);

    expect(response.results).toEqual([
      { id: mutation.id, status: "rejected", reason },
    ]);
  });

  it("rejects a modification that tries to delete or to move a row to the past", async () => {
    const dishId = newId();
    await a.apply(a.create("dishes", dishId, fields.dish("Tian")));
    await a.sync();

    const response = await a.push([
      a.update("dishes", dishId, { deletedAt: at("09:00") }),
      a.update("dishes", dishId, { id: newId() }),
      a.update("dishes", dishId, { updatedAt: at("09:00") }),
    ]);

    expect(statuses(response)).toEqual(["rejected", "rejected", "rejected"]);
    expect(await readRow(database, "dishes", dishId)).toMatchObject({
      name: "Tian",
      deletedAt: null,
    });
  });

  it("rejects a row that points to something unknown, and undoes it alone", async () => {
    const dishId = newId();
    const orphan = a.create(
      "dishIngredients",
      newId(),
      fields.ingredient(newId(), "Orphelin"),
    );
    const valid = a.create("dishes", dishId, fields.dish("Pissaladière"));
    const response = await a.push([orphan, valid]);

    expect(response.results).toEqual([
      {
        id: orphan.id,
        status: "rejected",
        reason: "constraint:dish_ingredients_dish_id_fkey",
      },
      { id: valid.id, status: "applied" },
    ]);
    expect(
      await readRow(database, "dishIngredients", orphan.rowId),
    ).toBeUndefined();
    expect(await readRow(database, "dishes", dishId)).toBeDefined();
  });

  it("rejects what is not a mutation at all, without recording it", async () => {
    const id = newId();
    const dishId = newId();
    const valid = a.create("dishes", dishId, fields.dish("Fougasse"));
    const response = await a.push([
      { id, table: "accounts", rowId: "nope" } as { id: string },
      valid,
    ]);

    expect(response.results).toEqual([
      { id, status: "rejected", reason: "invalid_mutation" },
      { id: valid.id, status: "applied" },
    ]);
    expect(await journalOf(id)).toEqual([]);
  });
});

describe("one transaction", () => {
  it("leaves nothing behind when the push fails midway", async () => {
    const first = a.create("dishes", newId(), fields.dish("Premier"));
    const second = a.create("dishes", newId(), fields.dish("Second"));

    // A connection that breaks while the second mutation is recorded.
    let journalWrites = 0;
    const flaky = {
      query: (...args: unknown[]) => {
        const sql = String(args[0]);
        if (sql.includes("insert into sync_journal") && ++journalWrites === 2) {
          return Promise.reject(new Error("connection lost"));
        }
        return (database.client.query as (...a: unknown[]) => unknown)(...args);
      },
    } as Pick<ClientBase, "query">;

    await expect(
      processPush(flaky, {
        session: ALICE,
        deviceId: a.id,
        mutations: [first, second],
        now: SERVER_NOW,
      }),
    ).rejects.toThrow("connection lost");

    expect(await readRow(database, "dishes", first.rowId)).toBeUndefined();
    expect(await journalOf(first.id)).toEqual([]);

    // The device sends the same mutations again: they are applied once.
    expect(statuses(await a.push([first, second]))).toEqual([
      "applied",
      "applied",
    ]);
  });
});

describe("the order of creation (ticket #158)", () => {
  const createdVersionOf = async (
    table: "mealDishes" | "shoppingItems",
    id: string,
  ) => (await readRow(database, table, id))?.createdVersion as number | null;

  it("numbers the creations of one push in the order of the queue, under one created_at", async () => {
    const dishId = newId();
    const meal = mealDish("2026-12-21", "dinner", dishId);
    const items = ["Pain", "Yaourts", "Beurre"].map((label) =>
      a.create("shoppingItems", newId(), fields.manualItem(label)),
    );
    const response = await a.push([
      items[0],
      a.create("dishes", dishId, fields.dish("Gratin")),
      a.create("mealDishes", meal.id, meal.fields),
      items[1],
      items[2],
    ]);
    expect(new Set(statuses(response))).toEqual(new Set(["applied"]));

    const versions = [
      await createdVersionOf("shoppingItems", items[0].rowId),
      await createdVersionOf("mealDishes", meal.id),
      await createdVersionOf("shoppingItems", items[1].rowId),
      await createdVersionOf("shoppingItems", items[2].rowId),
    ];
    expect(versions.every((version) => typeof version === "number")).toBe(true);
    expect(versions).toEqual([...versions].sort((x, y) => x! - y!));
    expect(new Set(versions).size).toBe(4);
    // One push, one transaction: one `createdAt` for all.
    const rows = response.rows.shoppingItems ?? [];
    expect(new Set(rows.map((row) => row.createdAt)).size).toBe(1);
    // The device receives it with the rows.
    expect(rows.map((row) => row.createdVersion)).toEqual(
      expect.arrayContaining([versions[0], versions[2], versions[3]]),
    );
  });

  it("numbers a later push after an earlier one, whichever device", async () => {
    const first = a.create("shoppingItems", newId(), fields.manualItem("Pain"));
    const second = b.create("shoppingItems", newId(), fields.manualItem("Ail"));
    await a.apply(first);
    await b.apply(second);
    expect(
      await createdVersionOf("shoppingItems", second.rowId),
    ).toBeGreaterThan((await createdVersionOf("shoppingItems", first.rowId))!);
  });

  it("refuses it in a creation and in a modification: the server alone writes it", async () => {
    const id = newId();
    const created = a.create("shoppingItems", newId(), {
      ...fields.manualItem("Pain"),
      createdVersion: 1,
    });
    await a.apply(a.create("shoppingItems", id, fields.manualItem("Ail")));
    const before = await createdVersionOf("shoppingItems", id);
    await a.sync();
    const updated = a.update("shoppingItems", id, { createdVersion: 1 });

    const response = await a.push([created, updated]);
    expect(response.results).toEqual([
      { id: created.id, status: "rejected", reason: "invalid_fields" },
      { id: updated.id, status: "rejected", reason: "invalid_fields" },
    ]);
    expect(await createdVersionOf("shoppingItems", id)).toBe(before);
  });

  it("keeps it through a modification, a deletion and a restoration", async () => {
    const id = newId();
    await a.apply(a.create("shoppingItems", id, fields.manualItem("Pain")));
    const created = await createdVersionOf("shoppingItems", id);
    await a.sync();
    await a.apply(a.update("shoppingItems", id, { label: "Pain complet" }));
    await a.sync();
    await a.apply(a.remove("shoppingItems", id));
    await a.sync();
    // « Annuler »: a modification that carries `deletedAt: null`.
    await a.apply(a.update("shoppingItems", id, { deletedAt: null }));

    const row = await readRow(database, "shoppingItems", id);
    expect(row).toMatchObject({ deletedAt: null, createdVersion: created });
    expect(row!.serverVersion).toBeGreaterThan(created!);
  });

  it("keeps it when a second creation of the same row merges into it", async () => {
    const dishId = newId();
    const ingredientId = newId();
    const meal = mealDish("2026-12-21", "dinner", dishId);
    await a.apply(
      a.create("dishes", dishId, fields.dish("Gratin")),
      a.create(
        "dishIngredients",
        ingredientId,
        fields.ingredient(dishId, "Lait"),
      ),
      a.create("mealDishes", meal.id, meal.fields),
    );
    await a.sync();
    await b.sync();
    const item = plannedItem(meal.id, ingredientId, true, at("10:00"));
    await a.apply(a.create("shoppingItems", item.id, item.fields));
    const created = await createdVersionOf("shoppingItems", item.id);

    await b.apply(
      b.create("shoppingItems", item.id, {
        ...item.fields,
        checkedAt: at("10:05"),
      }),
    );
    expect(await createdVersionOf("shoppingItems", item.id)).toBe(created);
  });

  it("gives a copy kept aside after a conflict a number of its own", async () => {
    const id = newId();
    await a.apply(a.create("shoppingItems", id, fields.manualItem("Pain")));
    await a.sync();
    await b.sync();
    await a.apply(a.update("shoppingItems", id, { label: "Pain complet" }));
    const rename = b.update("shoppingItems", id, { label: "Baguette" });
    const response = await b.push([rename]);
    expect(statuses(response)).toEqual(["conflict"]);

    const original = await createdVersionOf("shoppingItems", id);
    const copy = await readRow(
      database,
      "shoppingItems",
      conflictCopyId(rename.id),
    );
    expect(copy).toMatchObject({ conflictOf: id, label: "Baguette" });
    expect(copy!.createdVersion).toBeGreaterThan(original!);
  });
});

describe("two pushes at once", () => {
  // Longer than any other statement may take: the wait has its own limit.
  const HELD_MS = STATEMENT_TIMEOUT_MS + 500;

  it(
    "waits for the whole push of the other device, longer than a statement may take",
    async () => {
      const { rows } = await database.client.query("show search_path");
      const other = await connect();
      try {
        await other.query(`set search_path to ${rows[0].search_path}`);
        const order: string[] = [];
        let locked = () => {};
        const holding = new Promise<void>((resolve) => {
          locked = resolve;
        });
        // The first push, slow: it stops once it has the lock.
        const slow = {
          query: async (...args: Parameters<ClientBase["query"]>) => {
            const result: unknown = await other.query(...args);
            if (String(args[0]).includes("pg_advisory_xact_lock")) {
              locked();
              await new Promise((resolve) => setTimeout(resolve, HELD_MS));
            }
            return result;
          },
        } as unknown as ClientBase;
        const dishId = newId();
        const first = processPush(slow, {
          session: ALICE,
          deviceId: a.id,
          mutations: [a.create("dishes", dishId, fields.dish("Lent"))],
          now: SERVER_NOW,
        }).then((response) => {
          order.push("first");
          return response;
        });
        await holding;
        const started = performance.now();
        const second = b
          .push([b.create("dishes", newId(), fields.dish("Patient"))])
          .then((response) => {
            order.push("second");
            return response;
          });

        expect(statuses(await second)).toEqual(["applied"]);
        expect(performance.now() - started).toBeGreaterThan(
          STATEMENT_TIMEOUT_MS,
        );
        expect(statuses(await first)).toEqual(["applied"]);
        expect(order).toEqual(["first", "second"]);
      } finally {
        await other.end();
      }
    },
    HELD_MS + 10_000,
  );
});

/** The limits of a transaction: in force inside it, gone after it. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  IDLE_TRANSACTION_TIMEOUT_MS,
  STATEMENT_TIMEOUT_MS,
  beginBounded,
  inTransaction,
  limitStatements,
} from "./bounded";
import { getPool } from "./pool";
import { openTestDatabase, type TestDatabase } from "./testing";

let database: TestDatabase;

beforeAll(async () => {
  database = await openTestDatabase();
  await database.client.query("create table kept (n int)");
});

afterAll(async () => {
  await database.close();
});

/** The limits in force on the connection, in milliseconds. */
async function limits(db: Pick<TestDatabase["client"], "query">) {
  const { rows } = await db.query<{ name: string; setting: string }>(
    `select name, setting from pg_settings
     where name in ('statement_timeout', 'idle_in_transaction_session_timeout')`,
  );
  const of = (name: string) =>
    Number(rows.find((row) => row.name === name)!.setting);
  return {
    statement: of("statement_timeout"),
    idle: of("idle_in_transaction_session_timeout"),
  };
}

const BOUNDED = {
  statement: STATEMENT_TIMEOUT_MS,
  idle: IDLE_TRANSACTION_TIMEOUT_MS,
};

describe("a bounded transaction", () => {
  it.each(["commit", "rollback"])(
    "leaves no limit behind on the connection after a %s",
    async (end) => {
      const { client } = database;
      const before = await limits(client);
      expect(before).not.toEqual(BOUNDED);

      await beginBounded(client);
      expect(await limits(client)).toEqual(BOUNDED);
      await limitStatements(client, 1234);
      expect((await limits(client)).statement).toBe(1234);
      await client.query(end);

      expect(await limits(client)).toEqual(before);
    },
  );

  it("leaves none behind either after a statement it stopped", async () => {
    const { client } = database;
    const before = await limits(client);

    await beginBounded(client, { statementTimeoutMs: 50 });
    // 57014: query_canceled.
    await expect(client.query("select pg_sleep(5)")).rejects.toMatchObject({
      code: "57014",
    });
    await client.query("rollback");

    expect(await limits(client)).toEqual(before);
  });

  it("keeps the mode it is given", async () => {
    const { client } = database;

    await beginBounded(client, {
      mode: "isolation level repeatable read read only",
    });
    const { rows } = await client.query(
      `select current_setting('transaction_isolation') as isolation,
              current_setting('transaction_read_only') as read_only`,
    );
    await client.query("commit");

    expect(rows).toEqual([{ isolation: "repeatable read", read_only: "on" }]);
  });
});

describe("some work in a bounded transaction", () => {
  const kept = async () =>
    (await database.client.query("select n from kept order by n")).rows;

  it("is bounded, kept once done, and leaves nothing behind", async () => {
    const { client } = database;
    const before = await limits(client);

    const inside = await inTransaction(client, async (db) => {
      await db.query("insert into kept values (1)");
      return limits(db);
    });

    expect(inside).toEqual(BOUNDED);
    expect(await limits(client)).toEqual(before);
    expect(await kept()).toEqual([{ n: 1 }]);
  });

  it("is undone as a whole when it fails, with its own error", async () => {
    const { client } = database;
    const before = await limits(client);

    await expect(
      inTransaction(client, async (db) => {
        await db.query("insert into kept values (2)");
        await db.query("select 1 / 0");
      }),
    ).rejects.toMatchObject({ code: "22012" });

    expect(await limits(client)).toEqual(before);
    expect(await kept()).toEqual([{ n: 1 }]);
  });
});

describe("a transaction left open", () => {
  it("is closed by the database; the pool goes on with another connection", async () => {
    const pool = getPool();
    try {
      const client = await pool.connect();
      const closed = new Promise((resolve) => client.once("end", resolve));
      await beginBounded(client);
      await client.query("set local idle_in_transaction_session_timeout = 50");
      await closed;
      await expect(client.query("select 1")).rejects.toThrow();
      client.release();

      const { rows } = await pool.query("select 1 as n");
      expect(rows).toEqual([{ n: 1 }]);
    } finally {
      await pool.end();
      delete (globalThis as { coursesDbPool?: unknown }).coursesDbPool;
    }
  });
});

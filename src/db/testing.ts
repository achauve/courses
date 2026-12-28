import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import { connect } from "./connection";
import { migrate } from "./migrate";
import { grantRuntimeAccess } from "./runtime-access";

export interface TestDatabase {
  client: Client;
  /** The schema of the test, where `client` works. */
  schema: string;
  /** Drops the schema and closes the connection. */
  close: () => Promise<void>;
}

/**
 * Opens a connection that works in a brand-new, empty schema of the database
 * at DATABASE_URL, so that tests never touch development data.
 */
export async function openTestDatabase(): Promise<TestDatabase> {
  const client = await connect();
  const schema = `test_${randomUUID().replaceAll("-", "")}`;
  await client.query(`create schema ${schema}`);
  await client.query(`set search_path to ${schema}`);
  return {
    client,
    schema,
    close: async () => {
      await client.query(`drop schema ${schema} cascade`);
      await client.end();
    },
  };
}

export interface ReusableTestDatabase {
  /**
   * The database as the migrations left it, whatever was done with it before,
   * on a new connection. Closing it ends the connection and keeps the schema;
   * the next `open` closes it if that was not done.
   */
  open: () => Promise<TestDatabase>;
  /** Drops the schema. */
  drop: () => Promise<void>;
}

/**
 * A schema migrated once for a whole file whose tests each need a database of
 * their own (ticket #317): much cheaper than migrating before each test.
 *
 * What the migrations leave is kept aside: every row, and where each sequence
 * stands. `open` empties every table and puts those rows and those sequences
 * back. `truncate` gives each table and each index a new, empty file, so that
 * nothing remains of the previous test, not even the place its rows had: rows
 * read without an order come as they would in a new schema. Tables and
 * sequences are listed from the database, so that a new migration needs
 * nothing here.
 *
 * Only data is put back: a test that changes the schema itself (a table, a
 * trigger, a right) needs `openTestDatabase`.
 */
export async function prepareReusableDatabase(): Promise<ReusableTestDatabase> {
  const { client: owner, schema, close: drop } = await openTestDatabase();
  await migrate(owner);

  const { rows: tables } = await owner.query<{ name: string }>(
    "select tablename as name from pg_tables where schemaname = $1",
    [schema],
  );
  const start = `${schema}_start`;
  await owner.query(`create schema ${start}`);
  const filled: string[] = [];
  for (const { name } of tables) {
    const { rowCount } = await owner.query(
      `create table ${start}.${name} as table ${name}`,
    );
    if (rowCount !== 0) filled.push(name);
  }
  const { rows: sequences } = await owner.query<{ name: string }>(
    "select sequencename as name from pg_sequences where schemaname = $1",
    [schema],
  );
  for (const { name } of sequences) {
    await owner.query(
      `create table ${start}.${name} as select last_value, is_called from ${name}`,
    );
  }

  // The triggers would give the rows put back a new version.
  const reset = [
    "begin",
    `truncate ${tables.map(({ name }) => name).join(", ")}`,
    ...filled.flatMap((name) => [
      `alter table ${name} disable trigger user`,
      `insert into ${name} overriding system value table ${start}.${name}`,
      `alter table ${name} enable trigger user`,
    ]),
    ...sequences.map(
      ({ name }) =>
        `select setval('${name}', last_value, is_called) from ${start}.${name}`,
    ),
    "commit",
  ].join(";\n");

  let opened: TestDatabase | null = null;
  return {
    open: async () => {
      // A connection left open could hold a transaction, and its locks.
      await opened?.close();
      await owner.query(reset);
      const client = await connect();
      await client.query(`set search_path to ${schema}`);
      const database: TestDatabase = {
        client,
        schema,
        close: async () => {
          if (opened !== database) return;
          opened = null;
          await client.end();
        },
      };
      opened = database;
      return database;
    },
    drop: async () => {
      await opened?.close();
      await owner.query(`drop schema ${start} cascade`);
      await drop();
    },
  };
}

export interface RuntimeDatabase {
  /** A connection that works as the application does in production. */
  client: Client;
  /** The database user it works as. */
  role: string;
  close: () => Promise<void>;
}

/**
 * A second connection to the schema of `database`, as the application runs in
 * production (ticket #252): with a database user that has only the rights
 * `grantRuntimeAccess` gives. The user is made for the test (it can log in
 * nowhere) and the connection takes its identity with `set role`, which only
 * a test does: the application never does. The tests that go through it show
 * that the routes ask for nothing more than those rights.
 */
export async function openRuntimeDatabase(
  database: TestDatabase,
): Promise<RuntimeDatabase> {
  const role = `courses_rt_${randomUUID().replaceAll("-", "")}`;
  await database.client.query(`create role ${role} nologin`);
  await grantRuntimeAccess(database.client, { schema: database.schema, role });
  const client = await connect();
  await client.query(`set search_path to ${database.schema}`);
  await client.query(`set role ${role}`);
  return {
    client,
    role,
    close: async () => {
      await client.end();
      await database.client.query(`drop owned by ${role}`);
      await database.client.query(`drop role ${role}`);
    },
  };
}

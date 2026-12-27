import { randomUUID } from "node:crypto";

import type { Client } from "pg";

import { connect } from "./connection";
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
